import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { demoScope as scope, demoPassages, directPassages, pastePassages, readChatGPTFile, conversationPassages,
  searchPassages, proposeFindings, verifyEvidence, makeSubmission, applyReview, buildBrief, researchFeatures, followupOptions, chartForVisit, demoFHIR } from './index.mjs';

const branch = id => ({
  id,title:'Synthetic conversation',current_node:'b',
  mapping:{
    root:{id:'root',parent:null,message:null},
    a:{id:'a',parent:'root',message:{id:'a',author:{role:'user'},create_time:1733227200,content:{content_type:'multimodal_text',parts:['I have a headache.',{asset_pointer:'private-image'}]}}},
    b:{id:'b',parent:'a',message:{id:'b',author:{role:'assistant'},create_time:null,content:{content_type:'text',parts:['Consider keeping a diary.']}}},
    c:{id:'c',parent:'a',message:{id:'c',author:{role:'assistant'},create_time:null,content:{content_type:'text',parts:['Other branch.']}}}
  }
});
const bytes = value => new Blob([JSON.stringify(value)]);
const alternate = {...scope,encounterId:'another-visit'};
function approve(passages=demoPassages(),extra={}) {
  const candidates = proposeFindings(passages,scope);
  return makeSubmission({scope,passages,candidates,grants:{care:true,research:false},expectedVersion:0,
    idempotencyKey:'key-1',decisions:Object.fromEntries(candidates.map(c=>[c.id,{action:'accept'}])),...extra});
}

test('selected export branch excludes attachments, alternate versions and metadata',async()=>{
  const [thread] = await readChatGPTFile(bytes([branch('t-1')]));
  assert.deepEqual(thread.branches.map(b=>b.id),['b','c']);
  const passages = conversationPassages(thread,scope);
  assert.deepEqual(passages.map(p=>p.speaker),['patient','assistant']);
  assert.equal(passages[1].sourceDate,null);
  assert.equal(passages[0].sourceDate,new Date(1733227200000).toISOString());
  assert.equal(passages[0].locator,'t-1/a');
  assert.ok(!JSON.stringify(passages).includes('private-image'));
  assert.ok(!JSON.stringify(passages).includes('Other branch'));
  assert.equal(conversationPassages(thread,scope,'c').at(-1).text,'Other branch.');
});
test('ambiguous branches require a choice and malformed metadata gets a fallback',async()=>{
  const unmarked = branch('t-2');
  delete unmarked.current_node;
  const [thread] = await readChatGPTFile(bytes([unmarked]));
  assert.equal(thread.activeBranchId,null);
  assert.throws(()=>conversationPassages(thread,scope),/Choose a branch/);
  thread.mapping.a.message.create_time = 'yesterday';
  assert.throws(()=>conversationPassages(thread,scope,'b'),/timestamp/);
  await assert.rejects(readChatGPTFile(bytes({account:'other account files'})),/paste selected/);
});
test('hidden or non-user-facing assistant content never enters the selected transcript', async()=>{
  const data = branch('t-3');
  data.mapping.b.message.metadata = {is_visually_hidden_from_conversation:true};
  const [thread] = await readChatGPTFile(bytes([data]));
  assert.deepEqual(conversationPassages(thread,scope).map(p=>p.speaker), ['patient']);
});

// Minimal ZIP writer exercises stored and deflated members independently of the reader.
function testArchive(files) {
  const local = [], central = [];
  let offset=0;
  for (const [name,value,method] of files) {
    const body = Buffer.from(value), filename=Buffer.from(name), data = method===8?deflateRawSync(body):body;
    let crc=0xffffffff;
    for (const b of body) { crc^=b; for (let j=0;j<8;j++) crc=(crc&1) ? ((crc>>>1)^0xedb88320) : crc>>>1; }
    crc=(crc^0xffffffff)>>>0;
    const entry = Buffer.alloc(30);
    entry.writeUInt32LE(0x04034b50); entry.writeUInt16LE(20,4); entry.writeUInt16LE(method,8);
    entry.writeUInt32LE(crc,14); entry.writeUInt32LE(data.length,18); entry.writeUInt32LE(body.length,22); entry.writeUInt16LE(filename.length,26);
    const dir=Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50); dir.writeUInt16LE(20,4); dir.writeUInt16LE(20,6); dir.writeUInt16LE(method,10);
    dir.writeUInt32LE(crc,16); dir.writeUInt32LE(data.length,20); dir.writeUInt32LE(body.length,24);
    dir.writeUInt16LE(filename.length,28); dir.writeUInt32LE(offset,42);
    local.push(entry,filename,data); central.push(dir,filename); offset+=entry.length+filename.length+data.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length,8); end.writeUInt16LE(files.length,10);
  end.writeUInt32LE(directory.length,12); end.writeUInt32LE(offset,16);
  return new Blob([...local,directory,end]);
}
test('stored and deflated numbered conversation shards are combined, account files ignored',async()=>{
  const file=testArchive([['conversations-002.json',JSON.stringify([branch('two')]),8],
    ['account.json','This file must never be parsed.',0],['conversations-001.json',JSON.stringify([branch('one')]),0]]);
  const threads=await readChatGPTFile(file);
  assert.deepEqual(threads.map(t=>t.id),['one','two']);
});
test('invalid ZIP fails clearly',async()=>{
  await assert.rejects(readChatGPTFile(new Blob([Buffer.from([80,75,0,0])])),/ZIP directory/);
});
test('paste distinguishes a family purchase, self question, and prior advice',()=>{
  const p=pastePassages('Patient: My dad bought allergy tablets. Should I try them?\nChatGPT: You could keep a symptom diary.',scope);
  assert.deepEqual(proposeFindings(p,scope).map(c=>c.kind),['family_purchase','patient_question','received_advice']);
  assert.equal(proposeFindings(pastePassages('The patient takes two tablets daily.',scope),scope)[0].kind,'assistant_statement');
  assert.equal(pastePassages('Patient: I take two tablets daily.',scope,{recognizeSpeakers:false})[0].speaker,'assistant');
  assert.equal(proposeFindings(directPassages('I have a headache.',scope),scope)[0].speaker,'patient');
});
test('search and quotation checks verify encounter, speaker, locator and revision',()=>{
  const p=demoPassages(),foreign=demoPassages(alternate),c=proposeFindings(p,scope)[0];
  assert.equal(searchPassages([...foreign,...p],scope,'headache')[0].encounterId,scope.encounterId);
  assert.equal(verifyEvidence(c,p,scope),true);
  for (const override of [{speaker:'assistant'},{locator:'other'},{quote:'Invented quote.'},{contentVersion:'new'}])
    assert.equal(verifyEvidence({...c,...override},p,scope),false);
  assert.equal(verifyEvidence(c,p,alternate),false);
  assert.throws(()=>proposeFindings([...p,...foreign],scope),/outside/);
});
test('only approved excerpts are submitted and research-only information is absent from care',()=>{
  const p=demoPassages(),c=proposeFindings(p,scope);
  const body=approve(p,{decisions:{[c[0].id]:{action:'accept'},[c[1].id]:{action:'reject'},[c[2].id]:{action:'skip'},[c[3].id]:{action:'accept'}}});
  assert.deepEqual(body.findings.map(f=>f.id),[c[0].id]);
  assert.doesNotMatch(JSON.stringify(body),/diary|bed earlier|pharmacy/);
  const research=approve(p,{grants:{care:false,research:true}});
  assert.equal(research.findings.length,1);
  assert.equal(buildBrief(applyReview(null,research,scope),scope).chart.length,0);
  assert.throws(()=>applyReview(null,{...body,rawArchive:'private'},scope),/Unexpected data/);
  assert.throws(()=>applyReview(null,body,alternate),/different visit/);
});
test('retry, optimistic concurrency, edits, revision history and subsequent reimport',()=>{
  const p=demoPassages(),c=proposeFindings(p,scope),body=approve(p),original=applyReview(null,body,scope);
  assert.deepEqual(applyReview(original,body,scope),original);
  assert.throws(()=>applyReview(original,{...body,idempotencyKey:'losing-tab'},scope),/Refresh/);
  assert.throws(()=>applyReview(original,{...body,expectedVersion:1},scope),/different review/);
  const corrected=applyReview(original,approve(p,{expectedVersion:1,idempotencyKey:'correct',decisions:{[c[2].id]:{action:'edit',value:'I tried changing bedtime only once.'}}}),scope);
  assert.equal(corrected.findings.length,3);
  assert.equal(corrected.history.length,1);
  assert.equal(corrected.findings.at(-1).reviewSource,'Patient correction');
  const repeated=applyReview(corrected,{...body,expectedVersion:2,idempotencyKey:'re-import'},scope);
  assert.equal(repeated.findings.at(-1).value,'I tried changing bedtime only once.');
  assert.equal(repeated.findings.at(-1).quote,c[2].quote);
});
test('reimport after a withdrawal does not regrant approved research findings',()=>{
  const p=demoPassages(),withGrant=approve(p,{grants:{care:true,research:true}});
  let record=applyReview(null,withGrant,scope);
  record=applyReview(record,{...withGrant,expectedVersion:1,idempotencyKey:'withdraw',grants:{care:true,research:false},findings:[]},scope);
  record=applyReview(record,{...withGrant,expectedVersion:2,idempotencyKey:'later-import'},scope);
  assert.equal(record.findings.filter(f=>f.purposes.includes('research')).length,0);
});
test('only research-approved community evidence contributes to aggregated features',()=>{
  const careOnly=applyReview(null,approve(),scope);
  assert.deepEqual(researchFeatures(careOnly,scope),{consent:false,barriers:[]});
  const researchOnly=applyReview(null,approve(demoPassages(),{grants:{care:false,research:true}}),scope);
  assert.deepEqual(researchFeatures(researchOnly,scope),{consent:true,barriers:['pharmacy']});
  const p=demoPassages(), c=proposeFindings(p,scope).find(f=>f.kind==='community_barrier');
  const corrected=applyReview(researchOnly,approve(p,{grants:{care:false,research:true},expectedVersion:1,idempotencyKey:'fixed',
    decisions:{[c.id]:{action:'edit',value:'The pharmacy does not close early.'}}}),scope);
  assert.deepEqual(researchFeatures(corrected,scope).barriers,[]);
});
test('chart match isolates visits, distinguishes orders from reported use, preserves patient disagreement',()=>{
  const record=applyReview(null,approve(),scope);
  const before=buildBrief(record,scope), after=buildBrief(record,scope,followupOptions[0]);
  assert.deepEqual(before.chart.map(c=>c.kind),['visit_reason','medication_order','medication_record']);
  assert.equal(before.followup.status,'unanswered');
  assert.equal(after.discrepancies[0].patient,followupOptions[0]);
  assert.equal(after.followup.source,'Patient follow-up');
  assert.equal(buildBrief(record,scope,followupOptions[4]).followup.status,'declined');
  assert.deepEqual(chartForVisit(alternate,demoFHIR),[]);
  assert.throws(()=>buildBrief(record,alternate),/outside/);
});
