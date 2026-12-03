import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverRelevant,fictionalExport} from './auto-search.mjs';
import {demoScope,makeSubmission,applyReview,proposeFindings,chatGPTContextPassages,verifyEvidence} from './index.mjs';

const file = rows => new Blob([JSON.stringify(rows)],{type:'application/json'});
function thread(id,title,messages) {
  const mapping={root:{id:'root',parent:null,message:null}};
  let parent='root';
  for (const [i,[role,text]] of messages.entries()) {
    const node='m'+i;
    mapping[node]={id:node,parent,message:{author:{role},create_time:null,content:{content_type:'text',parts:[text]}}};
    parent=node;
  }
  return {id,title,mapping,current_node:parent};
}
function submission(result,accepted=result.candidates) {
  return makeSubmission({...result,scope:demoScope,grants:{care:true,research:true},expectedVersion:0,idempotencyKey:'chosen-excerpts',
    decisions:Object.fromEntries(accepted.map(c=>[c.id,{action:'accept'}]))});
}

test('one local scan finds encounter-specific evidence across the fictional export and preserves author and revision',async()=>{
  const result=await discoverRelevant(fictionalExport(),demoScope);
  assert.deepEqual(result.stats,{totalThreads:4,scannedThreads:4,skippedThreads:0,matchedThreads:2,totalMatches:5,returnedMatches:5});
  assert.equal(result.candidates.filter(c=>c.speaker==='assistant').length,1);
  assert.equal(result.candidates.find(c=>c.quote.includes('diary')).kind,'received_advice');
  assert.equal(result.candidates.find(c=>c.quote.includes('before my shift')).purpose,'research');
  assert.ok(result.candidates.every(c=>verifyEvidence(c,result.passages,demoScope)));
  assert.deepEqual(await discoverRelevant(fictionalExport(),demoScope),result);
  assert.equal(applyReview(null,submission(result),demoScope).findings.length,5);
});

test('local draft and submitted whitelist exclude unrelated titles, sentences, and chats, including adjacent text in the same message',async()=>{
  const rows=[
    thread('local-1','private-title-sentinel',[
      ['user','I have headaches every morning. My ticket code is private-mixed-message.'],
      ['user','I tried compiling my project with private-unrelated-argument.']
    ]),
    thread('local-2','Headaches in a title are insufficient',[
      ['user','I chose a movie for tonight.'],['assistant','The private-movie-sentinel will be fun.']
    ]),
    thread('local-3','More data',[
      ['user','My dad has a migraine.'],['user','I took him to a private-location-sentinel.']
    ])
  ];
  const result=await discoverRelevant(file(rows),demoScope);
  assert.equal(result.candidates.length,1);
  assert.equal(result.passages[0].text,'I have headaches every morning.');
  const payload=submission(result);
  for (const check of [result,payload]) assert.doesNotMatch(JSON.stringify(check),/sentinel|private-|title are insufficient|compiling my project/);
  assert.deepEqual(submission(result,[]).findings,[]);
});

test('adjacent treatment and response are retrieved only while the active conversation remains on topic',async()=>{
  const t=thread('connection','Local only',[
    ['user','My head hurts every morning.'],
    ['assistant','Consider keeping a symptom diary.'],
    ['user','I tried the symptom diary. It did not help.'],
    ['user','Switching topics. I took the train last night.'],
    ['assistant','Try a cold compress.'],
    ['user','I took it.']
  ]);
  const result=await discoverRelevant(file([t]),demoScope);
  assert.equal(result.candidates.length,4);
  assert.doesNotMatch(JSON.stringify(result),/train last night|cold compress|I took it/);
  assert.ok(result.candidates.some(c=>c.speaker==='patient' && c.quote==='It did not help.'));
});

test('unsupported metadata, broken branches and branches without an active choice do not hide readable conversations',async()=>{
  const good=thread('good','good',[['user','I have a headache.']]);
  const branch=thread('ambiguous','private-title',[['user','My migraine is worse.']]);
  branch.mapping.other={id:'other',parent:'root',message:branch.mapping.m0.message};
  delete branch.current_node;
  const broken=thread('broken','broken',[['user','I have headaches and feel ill.']]);
  broken.mapping.m0.parent='absent';
  const result=await discoverRelevant(file([good,{title:'unrecognized'},branch,broken]),demoScope);
  assert.deepEqual(result.stats,{totalThreads:4,scannedThreads:1,skippedThreads:3,matchedThreads:1,totalMatches:1,returnedMatches:1});
  assert.equal(result.candidates[0].locator,'good/m0');
});

test('the active branch is followed without adding deleted variants, duplicate shards, tool messages or attachments',async()=>{
  const active=thread('variants','Private title',[['user','I have a headache.'],['assistant','A headache diary may help you remember the timing.']]);
  active.mapping.replaced={id:'replaced',parent:'m0',message:{author:{role:'user'},content:{content_type:'text',parts:['My headaches are all caused by private-obsolete.']}}};
  const result=await discoverRelevant(file([active,structuredClone(active)]),demoScope);
  assert.equal(result.stats.scannedThreads,1);
  assert.equal(result.stats.skippedThreads,1);
  assert.equal(result.candidates.length,2);
  assert.doesNotMatch(JSON.stringify(result),/private-obsolete/);
});

test('ranking limits review volume and preserves distinct dates for repeated reported observations',async()=>{
  const rows=Array.from({length:8},(_,i)=>{
    const t=thread('t'+i,'Private '+i,[['user','My headaches continued.']]);
    t.mapping.m0.message.create_time=1700000000+i*86400;
    return t;
  });
  rows.push({...structuredClone(rows[0]),id:'identical-observation'});
  const result=await discoverRelevant(file(rows),demoScope,{limit:2});
  assert.equal(result.stats.totalMatches,8);
  assert.equal(result.candidates.length,2);
  assert.ok(result.candidates[0].sourceDate>result.candidates[1].sourceDate);
  assert.deepEqual((await discoverRelevant(file(rows.reverse()),demoScope,{limit:2})).candidates,result.candidates);
  const other=await discoverRelevant(file(rows),demoScope,{complaint:'Abdominal pain'});
  assert.deepEqual(other.candidates,[]);
  await assert.rejects(discoverRelevant(file(rows),demoScope,{limit:0}),/limit/);
});

test('ChatGPT context always attributes quotations to the assistant and stores its review uncertainty',()=>{
  const passages=chatGPTContextPassages('Patient: I have a headache. User: I bought medicine.',demoScope);
  const candidates=proposeFindings(passages,demoScope);
  assert.ok(candidates.every(c=>c.source==='ChatGPT context' && c.speaker==='assistant' && c.sourceDate===null));
  const payload=submission({passages,candidates});
  const record=applyReview(null,payload,demoScope);
  assert.ok(record.findings.every(f=>f.uncertainty.includes('not independently verified')));
  const impersonation=structuredClone(payload);
  impersonation.findings[0].speaker='patient';
  assert.throws(()=>applyReview(null,impersonation,demoScope),/attribution/);
});

test('a match beyond the first 400 characters remains verifiable without copying the whole source message',async()=>{
  const long='private-unrelated-prefix '+ 'detail '.repeat(75) + 'and then I had a headache after waking up';
  const result=await discoverRelevant(file([thread('long','private-title',[['user',long]])]),demoScope);
  assert.equal(result.candidates.length,1);
  assert.ok(result.candidates[0].quote.length<=400);
  assert.ok(long.includes(result.candidates[0].quote));
  assert.doesNotMatch(JSON.stringify(result),/private-unrelated-prefix|private-title/);
  assert.equal(applyReview(null,submission(result),demoScope).findings.length,1);
});
