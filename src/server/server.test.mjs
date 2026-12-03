import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { demoPassages, demoScope, makeSubmission, proposeFindings } from '../intake/index.mjs';
import { createDemoServer } from './main.mjs';

async function app(t) {
  const server = createDemoServer({ file:':memory:', databaseUrl: process.env.WARDLIGHT_TEST_DATABASE_URL || null });
  server.listen(0, '127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return () => {
    let cookie = '';
    return async (path, body, expected = 200) => {
      const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path,
        {method:body===undefined?'GET':'POST', headers:{cookie,'content-type':'application/json'}, body:JSON.stringify(body)});
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const data = await res.json();
      assert.equal(res.status, expected, JSON.stringify(data));
      return data;
    };
  };
}

test('single-use staff links lock roles and patient pairing works from a separate cookie jar', async t => {
  const device = await app(t), owner = device(), staff = device(), patient = device(), outsider = device();
  await owner('session'); await outsider('session');
  const invite = await owner('team/invites',{role:'clinician'});
  assert.deepEqual((await staff('team/accept',{token:invite.token})).roles,['clinician']);
  await outsider('team/accept',{token:invite.token},410);
  await staff('role',{role:'planner'},403);
  await staff('team/invites',{role:'outreach'},403);
  const visit = await staff('visits',{});
  await staff('pair',{token:visit.token,verificationCode:visit.verificationCode},403);
  await patient('pair',{token:visit.token,verificationCode:'incorrect'},403);
  await patient('pair',{token:visit.token,verificationCode:visit.verificationCode});
  await outsider('pair',{token:visit.token,verificationCode:visit.verificationCode},410);
  assert.deepEqual((await patient('session')).roles,['patient']);
  await patient('role',{role:'clinician'},403);
  await staff('visit',undefined,403);
  const encounters = await patient('visit');
  assert.equal(encounters.version,0);
  const passages = demoPassages(), candidates = proposeFindings(passages,demoScope);
  const sub = makeSubmission({scope:demoScope,passages,candidates,decisions:Object.fromEntries(candidates.map(c=>[c.id,{action:'accept'}])),
    grants:{care:true,research:true},idempotencyKey:'request-01',expectedVersion:0});
  const before = await owner('overview');
  const payload = {...sub,followup:'I did not fill it or take it.',contact:'email',researchProfile:{area:'queens',age:33}};
  const [first,retry] = await Promise.all([patient('review',payload),patient('review',payload)]);
  assert.equal(first.version,retry.version);
  await patient('review',{...payload,idempotencyKey:'stale-request'},409);
  const brief = await staff('brief');
  assert.equal(brief.discrepancies.length,1);
  assert(brief.findings.every(f=>f.purposes.includes('care')));
  const after = await owner('overview');
  assert.equal(after.contactable,before.contactable+1);
  assert.equal(after.signals.find(s=>s.id==='pharmacy').contributors,before.signals.find(s=>s.id==='pharmacy').contributors+1);
  await patient('withdraw',{purpose:'research'});
  assert.equal((await patient('visit')).contact,'email');
  assert.equal((await owner('overview')).contactable,before.contactable);
  assert.notEqual((await staff('brief')).findings.length,0);
  await patient('withdraw',{purpose:'care'});
  assert.equal((await staff('brief')).findings.length,0);
  await outsider('role',{role:'clinician'});
  assert.equal((await outsider('brief')).version,0);
});

test('frozen panel, durable simulated inbox, survey corrections and scenario separation', async t => {
  const device = await app(t), planner = device(), outreach = device(), respondent = device(), outsider = device();
  await planner('session'); await outsider('session');
  const team = await planner('team/invites',{role:'outreach'});
  await outreach('team/accept',{token:team.token});
  const preview = await planner('panels/preview',{preset:'city',size:60});
  assert.equal(preview.status,'feasible'); assert.equal(preview.memberIds,undefined);
  const panel = await planner('panels/freeze',{previewId:preview.id});
  assert.equal((await planner('panels/freeze',{previewId:preview.id})).id,panel.id);
  await outsider('panels/freeze',{previewId:preview.id},404);
  const wave = await planner('waves',{panelId:panel.id,question:'Was travel difficult?',options:['Yes','No']});
  await planner('waves/'+wave.id+'/release',{},403);
  await outreach('waves/'+wave.id+'/release',{dispatch:false});
  const queued = await outreach('inbox?limit=100');
  assert.equal(queued.invitations.length,60);
  const withdrawn = queued.invitations[0];
  await respondent('survey/'+withdrawn.url.split('=')[1],{action:'withdraw'});
  await outreach('waves/'+wave.id+'/dispatch',{});
  await outreach('waves/'+wave.id+'/simulate',{});
  const delivered = (await outreach('inbox?limit=100')).invitations;
  assert.equal(delivered.find(i=>i.id===withdrawn.id).status,'opted_out');
  const invitation = delivered.find(i=>i.channel !== 'call' && i.status==='delivered');
  const path = 'survey/'+invitation.url.split('=')[1];
  await respondent(path,{answer:'Yes'}); await respondent(path,{answer:'No'}); await respondent(path,{answer:'No'});
  const call = delivered.find(i=>i.channel === 'call' && i.status==='delivered');
  const callPath = 'survey/'+call.url.split('=')[1];
  await respondent(callPath,{answer:'Yes'},403);
  await outreach(callPath,{answer:'Yes'});
  const results = (await planner('waves')).waves[0];
  assert.equal(results.counts.invited,60); assert.equal(results.counts.responded,2);
  assert(results.counts.simulated>0); assert.deepEqual(results.answers,{Yes:1,No:1});
  assert.equal(results.groups.reduce((n,g)=>n+g.responded,0),2);
  await outreach('waves/'+wave.id+'/release',{});
  assert.equal((await outreach('inbox')).total,60);
  await planner('inbox',undefined,403);
});
