import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { d1Transaction } from './d1.mjs';
import { route } from '../src/server/api.mjs';
import { createHash } from 'node:crypto';
import { createReviewLink, permitHandoff, redeemReviewLink } from './chatgpt-handoff.mjs';
import {canOpenPersonalProfile, personalProfile} from './personal-profile.mjs';
import { handleMcp } from './mcp.mjs';
import { adamDemoFacts,adamDemoId } from '../src/intake/adam-demo.mjs';
import { normalizeDraftFacts } from '../src/intake/profile-draft.mjs';

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON;');
  sqlite.exec(readFileSync(new URL('./drizzle/0000_wardlight.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('./drizzle/0001_chatgpt_handoffs.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('./drizzle/0002_private_profiles.sql',import.meta.url),'utf8'));
  const db = {
    prepare(sql) {
      return { bind(...args) {
        const query = sqlite.prepare(sql);
        return { first: async () => query.get(...args), run: async () => ({meta: {changes:query.run(...args).changes}}), execute: () => ({ results:query.all(...args) }) };
      } };
    },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try { const results = stmts.map(s => s.execute()); sqlite.exec('COMMIT'); return results; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  const call = async (principal, path, body) => {
    const tx = d1Transaction(db, principal);
    const value = await route(tx, body ? 'POST' : 'GET', '/api/' + path, new URLSearchParams(), body ?? {}, null, () => {});
    await tx.commit();
    return value;
  };
  return { db, call, sqlite };
}

test('hosted owners persist across visits, and shared staff invitations grant exactly one role', async t => {
  const { call, sqlite } = fixture();
  t.after(() => sqlite.close());
  assert.equal((await call('owner','session')).owner,true);
  const draw = await call('owner','panels/preview',{preset:'city'});
  const frozen = await call('owner','panels/freeze',{name:'Shared draw',previewId:draw.id});
  const invite = await call('owner','team/invites',{ role:'planner' });
  const teammate = await call('colleague','team/accept',{ token:invite.token });
  assert.deepEqual(teammate.roles,['planner']);
  assert.equal((await call('colleague','session')).owner,false);
  assert.equal((await call('colleague','panels')).panels[0].id,frozen.id);
  await assert.rejects(call('colleague','role',{role:'clinician'}), {status:403});
  await assert.rejects(call('colleague','team/invites',{role:'outreach'}),{status:403});
  await assert.rejects(call('another','team/accept',{token:invite.token}),{status:410});
  await call('another','session');
  assert.deepEqual((await call('another','panels')).panels,[]);
});

test('racing invite accepts commit once, and stale workspace state cannot overwrite a peer', async t => {
  const { db, call, sqlite } = fixture(); t.after(() => sqlite.close());
  await call('owner','session');
  const {token} = await call('owner','team/invites',{role:'clinician'});
  const txs = ['a','b'].map(principal => d1Transaction(db,principal));
  for (const tx of txs) {
    await tx.session();
    const link = await tx.resolve('team',token,true);
    await tx.join(null,link.workspace,link.record_id);
  }
  await txs[0].commit();
  await assert.rejects(txs[1].commit(),{status:409});
  const writers = [d1Transaction(db,'owner'),d1Transaction(db,'a')];
  for (const [i,tx] of writers.entries()) {
    const session = await tx.session();
    const state = await tx.get(session.workspace);
    state.audit.push({ kind:'fixture',data:'🚀'.repeat(25000),i });
    await tx.save(session.workspace,state);
  }
  await writers[0].commit();
  await assert.rejects(writers[1].commit(),{status:409});
  const tx = d1Transaction(db,'a');
  const state = await tx.get((await tx.session()).workspace);
  assert.equal(state.audit.at(-1).i,0);
  assert.equal(state.audit.at(-1).data,'🚀'.repeat(25000));
});

test('paired accounts remain patient-only across devices and failed cross-role redemption retains the QR',async t => {
  const {call,sqlite} = fixture(); t.after(()=>sqlite.close());
  await call('owner','session');
  const invitation = await call('owner','team/invites',{role:'clinician'});
  await call('staff','team/accept',{token:invitation.token});
  const visit = await call('owner','visits',{});
  await assert.rejects(call('staff','pair',{token:visit.token,verificationCode:visit.verificationCode}),{status:403});
  await call('patient','pair',{token:visit.token,verificationCode:visit.verificationCode});
  const patient = await call('patient','session');
  assert.deepEqual(patient.roles,['patient']); assert.equal(patient.paired,true);
  await assert.rejects(call('patient','role',{role:'admin'}),{status:403});
  await assert.rejects(call('patient','panels'),{status:403});
  assert.throws(()=>d1Transaction({},''),{status:401});
});

test('an in-chat draft needs explicit permission, survives ciphertext-only handoff, and redeems only once', async t => {
  const {db,call,sqlite} = fixture();
  t.after(()=>sqlite.close());
  await call('owner','session');
  const pair = async principal => {
    const visit = await call('owner','visits',{});
    await call(principal,'pair',{token:visit.token,verificationCode:visit.verificationCode});
  };
  await pair('patient'); await pair('other');
  const run = async (principal,fn) => {
    const tx = d1Transaction(db,principal);
    const value = await fn(tx);
    await tx.commit(); return value;
  };
  const args = {synthetic:true,statements:['An invented patient described a headache.']};
  const rpc = (method,params) => ({jsonrpc:'2.0',id:7,method,params});
  const mcp = (principal,method,params) => handleMcp(rpc(method,params),principal,()=>d1Transaction(db,principal));
  const prepare = principal => mcp(principal,'tools/call',{name:'prepare_visit_review',arguments:args});
  assert.equal((await mcp('patient','tools/list')).result.tools.length,1);
  assert.equal((await mcp('patient','server/discover')).result.supportedVersions[0],'2026-07-28');
  assert.equal((await prepare('patient')).result.isError,true);
  await assert.rejects(run('owner',tx=>permitHandoff(tx,'owner','https://wardlight.example')),{status:403});
  await run('patient',tx=>permitHandoff(tx,'patient','https://wardlight.example'));
  await assert.rejects(run('patient',tx=>createReviewLink(tx,'patient',{...args,synthetic:false})),{status:422});
  const prepared = await prepare('patient');
  const text = prepared.result.content[0].text;
  assert.ok(!text.includes(args.statements[0]));
  const url = new URL(text.match(/\]\((https:[^)]+)\)/)[1]);
  assert.equal(url.origin,'https://wardlight.example');
  assert.equal(url.search,'?handoff=1');
  const fragments = new URLSearchParams(url.hash.slice(1));
  const iv = Buffer.from(fragments.get('iv'),'base64url');
  const draft = Buffer.from(fragments.get('draft'),'base64url');
  assert.equal(iv.length,12);
  const body = {ticket:fragments.get('ticket'),digest:createHash('sha256').update(iv).update(draft).digest('hex')};
  assert.doesNotMatch(sqlite.prepare('SELECT metadata FROM wl_chatgpt_handoffs').get().metadata,/headache|An invented|draft/);
  assert.equal((await prepare('patient')).result.isError,true);
  await assert.rejects(run('patient',tx=>permitHandoff(tx,'patient',url.origin)),{status:409});
  await assert.rejects(run('other',tx=>redeemReviewLink(tx,'other',body)),{status:410});
  await assert.rejects(run('patient',tx=>redeemReviewLink(tx,'patient',{...body,digest:'0'.repeat(64)})),{status:410});
  const concurrent = [d1Transaction(db,'patient'),d1Transaction(db,'patient')];
  const [unlock] = await Promise.all(concurrent.map(tx=>redeemReviewLink(tx,'patient',body)));
  await concurrent[0].commit();
  await assert.rejects(concurrent[1].commit(),{status:409});
  const key = await crypto.subtle.importKey('raw',Buffer.from(unlock.key,'base64url'),'AES-GCM',false,['decrypt']);
  const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv},key,draft);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(plain)),args.statements);
  await assert.rejects(run('patient',tx=>redeemReviewLink(tx,'patient',body)),{status:410});
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM wl_chatgpt_handoffs').get().n,0);
  await run('patient',tx=>permitHandoff(tx,'patient',url.origin));
  sqlite.exec('UPDATE wl_chatgpt_handoffs SET expires=1');
  assert.equal((await prepare('patient')).result.isError,true);
  await run('patient',tx=>permitHandoff(tx,'patient',url.origin));
  await prepare('patient');
  sqlite.exec('UPDATE wl_chatgpt_handoffs SET expires=1');
  await assert.rejects(run('patient',tx=>redeemReviewLink(tx,'patient',body)),{status:410});
});

test('short review links and the browser resume code share one encrypted, patient-bound draft', async t => {
  const {db,call,sqlite} = fixture(); t.after(()=>sqlite.close());
  await call('owner','session');
  for (const patient of ['patient','other']) {
    const visit = await call('owner','visits',{});
    await call(patient,'pair',{token:visit.token,verificationCode:visit.verificationCode});
  }
  const origin = 'https://wardlight.example';
  const run = async (principal,operation) => {
    const tx = d1Transaction(db,principal);
    const value = await operation(tx);
    await tx.commit();
    return value;
  };
  const grant = options => run('patient',tx=>permitHandoff(tx,'patient',origin,options));
  const redeem = (code,principal='patient') => run(principal,tx=>redeemReviewLink(tx,principal,{code}));
  const statements = ['A fictional patient reported a headache after waking.'];
  const prepare = (args={statements,synthetic:true}) => handleMcp({jsonrpc:'2.0',id:1,method:'tools/call',
    params:{name:'prepare_visit_review',arguments:args}},'patient',()=>d1Transaction(db,'patient'));
  const parseUrl = rpc => new URL(rpc.result.content[0].text.match(/\]\((https:[^)]+)\)/)[1]);

  // A current browser may upgrade an untouched old-format permit after deployment.
  const legacyPending = await grant({});
  const first = await grant({version:2});
  assert.equal(legacyPending.expiresAt,first.expiresAt);
  assert.equal(first.version,2);
  assert.match(first.resumeCode,/^[a-f0-9]{64}$/);
  assert.deepEqual(await grant({version:2}),first);
  await assert.rejects(redeem(first.resumeCode),{status:409});
  await assert.rejects(redeem('0'.repeat(64)),{status:410});
  await assert.rejects(redeem(first.resumeCode.toUpperCase()),{status:422});
  const firstUrl = parseUrl(await prepare());
  assert.equal(firstUrl.href,origin+'/?review='+first.resumeCode);
  const stored = sqlite.prepare('SELECT metadata FROM wl_chatgpt_handoffs').get().metadata;
  assert.ok(!stored.includes(first.resumeCode));
  assert.ok(!stored.includes(statements[0]));
  assert.deepEqual(Object.keys(JSON.parse(stored)).sort(),['ciphertext','codeHash','iv','phase','version']);
  await assert.rejects(redeem(first.resumeCode,'other'),{status:410});
  assert.equal((await prepare()).result.isError,true);
  await assert.rejects(grant({version:2}),{status:409});

  // A replacement revokes an already-prepared code without waiting for its TTL.
  const replaced = await grant({replace:true});
  assert.notEqual(replaced.resumeCode,first.resumeCode);
  await assert.rejects(redeem(first.resumeCode),{status:410});
  await assert.rejects(redeem(replaced.resumeCode),{status:409});
  const url = parseUrl(await prepare());
  assert.equal(url.searchParams.get('review'),replaced.resumeCode);
  const readers = [d1Transaction(db,'patient'),d1Transaction(db,'patient')];
  const [envelope] = await Promise.all(readers.map(tx=>redeemReviewLink(tx,'patient',{code:replaced.resumeCode})));
  await readers[0].commit();
  await assert.rejects(readers[1].commit(),{status:409});
  assert.deepEqual(Object.keys(envelope).sort(),['ciphertext','iv','ok']);
  const key = await crypto.subtle.importKey('raw',Buffer.from(replaced.resumeCode,'hex'),{name:'AES-GCM'},false,['decrypt']);
  const iv = Buffer.from(envelope.iv,'base64url');
  const ciphertext = Buffer.from(envelope.ciphertext,'base64url');
  const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv},key,ciphertext);
  const expectedDraft={mode:'demo',fixture:adamDemoId,facts:adamDemoFacts()};
  assert.deepEqual(JSON.parse(new TextDecoder().decode(plain)),expectedDraft);
  ciphertext[0] ^= 1;
  await assert.rejects(crypto.subtle.decrypt({name:'AES-GCM',iv},key,ciphertext));
  await assert.rejects(redeem(replaced.resumeCode),{status:410});
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM wl_chatgpt_handoffs').get().n,0);
  // Both newly advertised and cached tool schemas produce the same authored, source-labelled fixture.
  for(const request of [{mode:'demo'},{mode:'demo',facts:[{field:'city',value:'Unrelated caller input',context:''}]}]){
    const next=await grant({version:2});
    assert.equal(parseUrl(await prepare(request)).searchParams.get('review'),next.resumeCode);
    const data=await redeem(next.resumeCode);
    const key=await crypto.subtle.importKey('raw',Buffer.from(next.resumeCode,'hex'),'AES-GCM',false,['decrypt']);
    const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(data.iv,'base64url')},key,Buffer.from(data.ciphertext,'base64url'));
    assert.deepEqual(JSON.parse(new TextDecoder().decode(decoded)),expectedDraft);
  }
  assert.deepEqual(normalizeDraftFacts(expectedDraft.facts,{fixture:adamDemoId}),expectedDraft.facts);
  assert.throws(()=>normalizeDraftFacts(expectedDraft.facts));
  assert.equal((await call('patient','profile')).version,0);
  const namesake=await call('patient','profile',{expectedVersion:0,facts:[{field:'displayName',value:'Adam',context:'A different fictional patient',source:'sample'}]});
  assert.equal(namesake.fixture,undefined);
  assert.ok(namesake.chartFacts.length>0);
  const saved=await call('patient','profile',{expectedVersion:namesake.version,facts:adamDemoFacts(),fixture:adamDemoId});
  assert.equal(saved.label,'Adam');
  assert.equal(saved.age,24);
  assert.equal(saved.area,null);
  assert.deepEqual(saved.chartFacts,[]);
  assert.ok(saved.facts.every(f=>f.source==='sample'&&f.context.length>20));
  assert.ok(saved.facts.every(f=>!['diagnoses','medicationOrders','tests'].includes(f.field)));
  const edited=await call('patient','profile',{expectedVersion:saved.version,facts:[{field:'displayName',value:'Edited name',context:'',source:'patient'}]});
  assert.equal(edited.fixture,adamDemoId);
  await call('owner','role',{role:'clinician'});
  const brief=await call('owner','brief');
  assert.equal(brief.profile.id,saved.id);
  assert.deepEqual(brief.profile.chartFacts,[]);
  assert.deepEqual(brief.chart,[]);
  const expiring = await grant({version:2});
  await prepare();
  sqlite.exec('UPDATE wl_chatgpt_handoffs SET expires=1');
  await assert.rejects(redeem(expiring.resumeCode),{status:410});
});

test('ChatGPT-first demo returns the public sample before setup or when a prepared draft already exists',async t=>{
  const {db,call,sqlite}=fixture();t.after(()=>sqlite.close());
  const origin='https://wardlight.example';
  const tool=(actor,args)=>handleMcp({jsonrpc:'2.0',id:1,method:'tools/call',
    params:{name:'prepare_visit_review',arguments:args}},actor,()=>d1Transaction(db,actor),false,origin);
  const args={mode:'demo',facts:[{field:'occupation',value:'Caller input must stay out',context:''}]};
  function checkDirect(rpc){
    assert.equal(rpc.result.isError,undefined);
    const text=rpc.result.content[0].text;
    assert.ok(text.includes(origin+'/?demo=adam#intake'));
    assert.ok(text.includes('No patient data has been saved'));
    assert.ok(!text.includes(args.facts[0].value));
  }
  checkDirect(await tool(null,args));
  checkDirect(await tool('patient',args));
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM wl_accounts').get().n,0);
  assert.equal((await tool('patient',{mode:'personal',facts:args.facts})).result.isError,true);
  await call('owner','session');
  const visit=await call('owner','visits',{});
  await call('patient','pair',{token:visit.token,verificationCode:visit.verificationCode});
  checkDirect(await tool('patient',args));
  const tx=d1Transaction(db,'patient');
  const grant=await permitHandoff(tx,'patient',origin,{version:2});
  await tx.commit();
  assert.ok((await tool('patient',args)).result.content[0].text.includes('?review='+grant.resumeCode));
  checkDirect(await tool('patient',args));
  const redeem=d1Transaction(db,'patient');
  assert.equal((await redeemReviewLink(redeem,'patient',{code:grant.resumeCode})).ok,true);
  await redeem.commit();
  assert.equal((await call('patient','profile')).version,0);
});

test('private profiles stay encrypted, identity-scoped and separate from demo patient lookups', async t => {
  const {db,call,sqlite}=fixture(); t.after(()=>sqlite.close());
  const key='a5'.repeat(32), env={WARDLIGHT_PERSONAL_OWNER_EMAIL:'private@example.invalid',WARDLIGHT_PROFILE_KEY:key};
  assert.equal(canOpenPersonalProfile(env,'person','PRIVATE@example.invalid'),true);
  assert.equal(canOpenPersonalProfile(env,'other','other@example.invalid'),false);
  assert.equal(canOpenPersonalProfile({},'person','private@example.invalid'),false);
  const facts=[{field:'occupation',value:'Private test role',context:'Explicitly stated',source:'patient'}];
  await call('person','session'); await call('other','session');
  assert.equal((await personalProfile(db,'person',key,'POST',{expectedVersion:0,facts})).version,1);
  assert.deepEqual((await personalProfile(db,'person',key,'GET',{})).facts,facts);
  assert.deepEqual((await personalProfile(db,'other',key,'GET',{})).facts,[]);
  assert.equal((await personalProfile(db,'person',key,'POST',{expectedVersion:0,facts})).version,1);
  await assert.rejects(personalProfile(db,'person',key,'POST',{expectedVersion:0,facts:[]}),{status:409});
  assert.ok(!JSON.stringify(sqlite.prepare('SELECT * FROM wl_private_profiles').all()).includes('Private test role'));
  await call('person','role',{role:'clinician'});
  assert.ok(!JSON.stringify(await call('person','patients')).includes('Private test role'));
  await assert.rejects(personalProfile(db,'person',key,'POST',{expectedVersion:1,facts:[{...facts[0],source:'sample'}]}),{status:422});
  await assert.rejects(personalProfile(db,'person',key,'POST',{expectedVersion:1,fixture:adamDemoId,facts:[]}),{status:422});
});
test('personal handoff needs the owner, matches its destination and works without fictional pairing',async t=>{
  const {db,call,sqlite}=fixture(); t.after(()=>sqlite.close()); await call('owner','session');
  const run=async(actor,fn)=>{const tx=d1Transaction(db,actor);const result=await fn(tx);await tx.commit();return result};
  const options={version:2,mode:'personal'};
  await assert.rejects(run('other',tx=>permitHandoff(tx,'other','https://demo.example',options,false)),{status:403});
  const grant=await run('owner',tx=>permitHandoff(tx,'owner','https://demo.example',options,true));
  await assert.rejects(run('owner',tx=>createReviewLink(tx,'owner',{mode:'personal'},true)),{status:422});
  await assert.rejects(run('owner',tx=>createReviewLink(tx,'owner',{mode:'personal',facts:adamDemoFacts()},true)),{status:422});
  const args={mode:'personal',facts:[{field:'sleep',value:'Two awakenings',context:'Self-report in the last week.'}]};
  const url=new URL(await run('owner',tx=>createReviewLink(tx,'owner',args,true)));
  assert.equal(url.searchParams.get('profile'),'personal');
  await assert.rejects(run('owner',tx=>redeemReviewLink(tx,'owner',{code:grant.resumeCode})),{status:403});
  await assert.rejects(run('other',tx=>redeemReviewLink(tx,'other',{mode:'personal',code:grant.resumeCode},true)),{status:410});
  const result=await run('owner',tx=>redeemReviewLink(tx,'owner',{mode:'personal',code:grant.resumeCode},true));
  assert.ok(result.ciphertext);assert.ok(!JSON.stringify(result).includes('awakenings'));
  const key=await crypto.subtle.importKey('raw',Buffer.from(grant.resumeCode,'hex'),'AES-GCM',false,['decrypt']);
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(result.iv,'base64url')},key,Buffer.from(result.ciphertext,'base64url'));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(plain)),args);
});

