import test from 'node:test';
import assert from 'node:assert/strict';
import {searchProfileArchive,extractProfileFacts} from './profile-search.mjs';

test('broad sample covers personal, medical and neighborhood fields plus a stated visit reason',async()=>{
  const result=await searchProfileArchive(); const fields=new Set(result.facts.map(f=>f.field));
  assert.equal(result.coverage.conversations,3);
  for(const id of ['school','workSchedule','streetAddress','neighborhood','race','income','familyDynamics','communityInvolvement','purchases','allergies','sleep','food','gastrointestinal','communityProblems'])assert.ok(fields.has(id),id);
  assert.ok(fields.has('visitReason'),'visitReason');assert.ok(fields.has('symptomTimeline'),'symptomTimeline');assert.equal(fields.has('diagnoses'),false);
  assert.ok(result.facts.every(f=>f.source==='sample'&&f.evidence.speaker==='patient'));
});
test('archive extraction preserves questions and skips another speaker’s diagnoses and demographic guesses',()=>{
  const passage=(speaker,text)=>({speaker,text,locator:'sample/1',sourceDate:null});
  const facts=extractProfileFacts([passage('assistant','Your race is probably white. You were diagnosed with insomnia.'),
    passage('patient','My mother has headaches. Could my sleep schedule affect my appetite?')]);
  assert.deepEqual([...new Set(facts.map(f=>f.field))].sort(),['food','sleep']);
  assert.ok(facts.every(f=>f.value.endsWith('?')));
});
