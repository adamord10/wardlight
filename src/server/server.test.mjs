import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demoPassages, demoScope, makeSubmission, proposeFindings } from '../intake/index.mjs';
import { createDemoServer } from './main.mjs';
import { openStore } from './store.mjs';
import { route } from './api.mjs';
import { getSignals } from './community.mjs';
import { enteredFrame } from './profiles.mjs';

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

test('panel deletion is planner-scoped, removes only draft waves and invalidates the original preview', async t => {
  const device = await app(t), planner = device(), outreach = device(), outsider = device();
  await planner('session'); await outsider('session');
  const invite = await planner('team/invites',{role:'outreach'});
  await outreach('team/accept',{token:invite.token});

  async function makePanel() {
    const preview = await planner('panels/preview',{preset:'city',size:20});
    const panel = await planner('panels/freeze',{previewId:preview.id});
    return {panel,preview};
  }
  const disposable = await makePanel(), retained = await makePanel();
  const makeWave = panel => planner('waves',{panelId:panel.id,question:'Was transportation available?'});
  const draft = await makeWave(disposable.panel);
  const keptDraft = await makeWave(retained.panel);
  const released = await makeWave(retained.panel);
  await outreach('waves/'+released.id+'/release',{dispatch:false});

  const remove = 'panels/'+disposable.panel.id+'/delete';
  await outreach(remove,{},403);
  await outsider(remove,{},404);
  await planner('panels/'+retained.panel.id+'/delete',{},409);
  assert.equal((await planner(remove,{})).deleted,disposable.panel.id);
  await planner('panels/freeze',{previewId:disposable.preview.id},404);
  assert.equal((await planner('panels/freeze',{previewId:retained.preview.id})).id,retained.panel.id);
  const {panels} = await planner('panels');
  assert.deepEqual(panels.map(panel=>[panel.id,panel.releasedWaves]),[[retained.panel.id,1]]);
  const {waves} = await planner('waves');
  assert.deepEqual(new Set(waves.map(wave=>wave.id)),new Set([keptDraft.id,released.id]));
  await outreach('waves/'+draft.id+'/release',{},404);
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

test('two paired patients retain independent profiles; the clinician directory and research frame enforce purpose and source', async t => {
  const device=await app(t),owner=device(),first=device(),second=device(),otherWorkspace=device();
  await owner('session');await otherWorkspace('session');
  async function pair(patient){
    const v=await owner('visits',{});
    await patient('pair',{token:v.token,verificationCode:v.verificationCode});
    return patient('profile');
  }
  const a=await pair(first), b=await pair(second);
  assert.notEqual(a.id,b.id);
  assert(a.chartFacts.some(f=>f.field==='medicationOrders'&&f.source==='chart'));
  assert(a.unknownFields.includes('visitReason'));assert(a.unknownFields.includes('medicationUse'));
  assert.deepEqual(b.chartFacts,[]);
  const make=(field,value,context='',source='patient')=>({field,value,context,source});
  const submission={expectedVersion:0,idempotencyKey:'first-save',facts:[make('displayName','Fictional Jordan'),make('age',28),
    make('communityProblems','Our pharmacy closes before my shift ends.',{period:'Last month',place:{level:'neighborhood'}}),
    make('medicationUse','Did not take naproxen.',{action:'unfilled'},'chatgpt')]};
  const saved=await first('profile',submission);
  assert.equal(saved.version,1);assert.equal(saved.conflicts[0].field,'medicationUse');
  assert.equal(saved.facts[2].context.place.level,'neighborhood');
  assert(saved.unknownFields.includes('race'));
  assert.equal((await first('profile',submission)).version,1);
  await first('profile',{...submission,idempotencyKey:'stale'},409);
  await second('profile',{expectedVersion:0,facts:[make('medicationOrders','Other drug','','chart')]},422);
  const secondSaved=await second('profile',{expectedVersion:0,facts:[make('displayName','Fictional Amari'),make('age',40),
    make('healthTags',['sleep','food']),make('race',['Self-described group'])]});
  assert.deepEqual(secondSaved.grants,{care:true,research:true});
  assert.equal((await first('profile')).label,'Fictional Jordan');
  assert.equal((await second('visit')).findings.length,0);
  await first('patients',undefined,403);
  await owner('patients',undefined,403);
  await owner('role',{role:'clinician'});
  const list=await owner('patients?source=entered&limit=1');
  assert.equal(list.total,2);assert.equal(list.patients.length,1);assert.equal(list.counts.seeded,1600);
  assert.equal((await owner('patients?source=entered&q=amari')).patients[0].id,b.id);
  assert.equal((await owner('patients/'+a.id)).facts[2].source,'patient');
  assert.equal((await owner('brief?patientId='+b.id)).profile.label,'Fictional Amari');
  await otherWorkspace('role',{role:'clinician'});
  await otherWorkspace('patients/'+a.id,undefined,404);
  await owner('role',{role:'planner'});
  assert.equal((await owner('signals?source=entered')).eligible,2);
  assert.equal((await owner('panels/preview',{source:'entered'})).status,'feasible');
  const draw={preset:'city',source:'entered',balance:[],eligibility:{all:[]},size:2,requiresRecontact:false};
  const preview=await owner('panels/preview',draw);
  assert.equal(preview.status,'feasible');assert.equal(preview.counts.contactable,0);
  assert.equal(preview.spec.source,'entered');
  const frozen=await owner('panels/freeze',{previewId:preview.id});
  assert.equal(frozen.summary.spec.source,'entered');
  const before=await owner('panels/preview',draw);
  await first('withdraw',{purpose:'research'});
  const refreshed=await first('profile');
  await first('profile',{facts:refreshed.facts,expectedVersion:refreshed.version});
  assert.equal((await first('profile')).grants.research,false);
  await owner('panels/freeze',{previewId:before.id},409);
  const after=await owner('panels/preview',draw);
  assert.equal(after.status,'infeasible');assert.equal(after.counts.eligible,1);
  await second('withdraw',{purpose:'care'});
  await owner('role',{role:'clinician'});
  await owner('patients/'+b.id,undefined,404);
  assert.equal((await owner('patients?source=entered')).total,1);
});

test('a saved patient profile reopens under the same session after restarting SQLite',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wardlight-profile-'));
  const db=join(dir,'rehearsal.sqlite');let store=openStore(db);
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true})});
  let cookie;
  const call=(method,path,body={})=>store.atomic(tx=>route(tx,method,'/api/'+path,new URLSearchParams(),body,cookie,s=>{cookie=s}));
  await call('GET','session');
  const invite=await call('POST','visits');
  await call('POST','pair',{token:invite.token,verificationCode:invite.verificationCode});
  const profile=await call('POST','profile',{expectedVersion:0,facts:[{field:'age',value:27,source:'sample'}]});
  store.close();store=openStore(db);
  const restored=await call('GET','profile');
  assert.equal(restored.id,profile.id);
  assert.equal(restored.version,1);assert.equal(restored.facts[0].value,27);
});

test('entered community themes count each consenting contributor once and suppress rare groups',()=>{
  const state={withdrawn:[]};
  const pool=Array.from({length:24},(_,i)=>{
    const facts=i<13?[{field:'communityProblems',value:'Difficulty finding safe housing',source:'patient'},
      {field:'barriers',value:['housing'],source:'patient'}]:[];
    if(i===20)facts.push({field:'communityProblems',value:'Air pollution',source:'patient'});
    return enteredFrame(state,'p-'+i,{profile:{facts,grants:{care:true,research:i!==0}}});
  });
  const report=getSignals(pool,10,'entered');
  assert.equal(report.eligible,23);
  assert.deepEqual(report.signals.map(s=>[s.id,s.contributors,s.denominator]),[['housing',12,23]]);
  assert(!JSON.stringify(report).includes('Difficulty finding safe housing'));
});

test('community themes exclude negated issues and retain reported barriers',()=>{
  function themes(value){
    return enteredFrame({withdrawn:[]},'p-example',{profile:{
      grants:{care:true,research:true},facts:[{field:'communityProblems',value,source:'patient'}]
    }}).barriers;
  }
  assert.deepEqual(themes('No housing issues'),[]);
  assert.deepEqual(themes('We have no housing issues, but the bus is unreliable.'),['transport']);
  assert.deepEqual(themes('No affordable housing is available.'),['housing']);
});
