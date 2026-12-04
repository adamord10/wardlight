import {conversationPassages,readChatGPTFile,demoScope} from './sources.mjs';
import {profileFields} from './profile.mjs';

// Read only active branches and statements made by the speaker. Keep a question in
// its original wording so an allergy question never becomes a recorded allergy.
const fields = new Map(profileFields.flatMap(f=>[[f.id.toLowerCase(),f],[f.label.toLowerCase(),f]]));
fields.set('food concerns',fields.get('food')); // Earlier exports used this label.
const rules = [
  ['displayName',/^my (?:preferred )?name is (.+)$/i],
  ['age',/\bI(?: am|'m) (\d{1,3})(?: years? old|\s+years? of age)\b/i],
  ['school',/\bI (?:study|go to school|attend classes) at (.+)$/i],
  ['employer',/\bI work (?:at|for) (.+)$/i],['occupation',/\bI work as (.+)$/i],
  ['workSchedule',/\bI work (day|night|rotating) shifts?\b/i],
  ['neighborhood',/\bmy neighbou?rhood is (.+)$/i],['streetAddress',/\bmy (?:street |home )?address is (.+)$/i],
  ['race',/\bmy (?:self-identified )?race is (.+)$/i],['ethnicity',/\bmy ethnicity is (.+)$/i],
  ['language',/\bmy preferred language is (.+)$/i],['communityInvolvement',/\bI volunteer (.+)$/i],
  ['livingSituation',/\bI live (?:alone|with|in a|in an)\b/i],['familyDynamics',/\b(?:my family|our family|my family dynamics)\b/i],
  ['economicStrain',/\b(?:I (?:struggle|have trouble) (?:to )?(?:pay|afford)|my (?:budget|financial situation)|my rent)\b/i],
  ['communityProblems',/\b(?:in (?:my|our) neighbou?rhood|our community|our bus service|our local|my community)\b/i],
  ['purchases',/\bI (?:recently )?(?:bought|purchased|picked up|ordered)\b.*\b(?:medicine|monitor|pharmacy|tablets?|medication|supplement|antihistamine|thermometer|test kit)\b/i],
  ['sleep',/\b(?:sleep|insomnia|waking up|bedtime)\b/i],['food',/\b(?:food|meals?|dairy|eating|appetite|diet)\b/i],
  ['gastrointestinal',/\b(?:gut|stomach|bloating|nausea|bowel|reflux)\b/i],['headache',/\b(?:headaches?|migraines?)\b/i],
  ['allergies',/\b(?:I(?:'m| am) allergic|my allerg(?:y|ies)|I get hives)\b/i],
  ['medicationUse',/\bI (?:have |haven't )?(?:take|took|stopped taking|did not take|started taking)\b/i],
  ['caregiving',/\bI (?:care for|look after|am a caregiver)\b/i],
];
function optionValue(def,value) {
  if(def.id==='age') return /^\d{1,3}$/.test(value)&&Number(value)<=125 ? value : null;
  if(!def.options) return value;
  const normalized=value.trim().toLowerCase();
  return def.options.find(o=>o.id===normalized||o.label.toLowerCase()===normalized)?.id ?? null;
}
function matches(sentence) {
  const label=/^([^:]{1,55}):\s*(.+)$/.exec(sentence);
  if(label && fields.has(label[1].trim().toLowerCase())) {
    const def=fields.get(label[1].trim().toLowerCase());
    return [[def.id,optionValue(def,label[2].trim().replace(/[.]$/,''))]];
  }
  if(!/\b(?:i|my|our|we|me)\b/i.test(sentence) || /\b(?:my|our) (?:mom|mother|dad|father|child|sibling|partner|friend|cat|dog) (?:has|had|is allergic|was diagnosed)\b/i.test(sentence)) return [];
  const result=[];
  for(const [field,pattern] of rules) {
    const match=pattern.exec(sentence);
    if(!match) continue;
    const target=fields.get(field.toLowerCase());
    const raw=match[1]?.trim().replace(/[.]$/,'') || sentence;
    result.push([field,optionValue(target,raw)]);
  }
  return result;
}
export function extractProfileFacts(passages,source='archive') {
  const buckets=new Map(), seen=new Set();
  for(const p of passages) {
    if(p.speaker!=='patient' || typeof p.text!=='string') continue;
    for(const s of p.text.split(/(?<=[.!?])\s+(?=[A-Z])|[\r\n]+/u)) {
      const excerpt=s.trim();
      if(!excerpt || excerpt.length>650) continue;
      for(const [field,value] of matches(excerpt)) {
        if(!value) continue;
        const key=field+'|'+value.toLowerCase();
        const bucket=buckets.get(field)||[];
        if(seen.has(key)||bucket.length>=8) continue;
        const evidence={speaker:'patient',locator:p.locator,excerpt,sourceDate:p.sourceDate??null};
        bucket.push({field,value,source,context:excerpt,evidence});buckets.set(field,bucket);seen.add(key);
      }
    }
  }
  // Give each observed topic a slot before taking additional evidence for the same topic.
  const out=[];
  for(let i=0;i<8;i++) for(const rows of buckets.values()) if(rows[i]&&out.length<80) out.push(rows[i]);
  return out;
}
function sampleThread(id,messages) {
  const mapping={root:{id:'root',parent:null,message:null}};
  let parent='root';
  for(const [i,text] of messages.entries()){
    const key='m'+i;
    mapping[key]={id:key,parent,message:{id:key,author:{role:'user'},create_time:1796148000+i*60,content:{content_type:'text',parts:[text]}}};
    parent=key;
  }
  return {id,title:id,mapping,current_node:parent};
}
export function sampleProfileArchive() {
  return new Blob([JSON.stringify([
    sampleThread('fictional-home',['My preferred name is Alex Rowan. I am 32 years old.','School: Harbor Night College\nStudent status: yes\nOccupation: library assistant\nWork schedule: rotating','My neighborhood is Harbor Point. Borough: Queens\nMy address is 14 Example Walk.','I live with my sister and share the rent. My family checks in every weekend. I volunteer at the community garden on Sundays.','Language: English\nSelf-identified race: multiracial\nIncome: middle']),
    sampleThread('fictional-health',['I bought a blood pressure monitor at the pharmacy last month.','I get hives after eating cashews.','Does my rotating schedule affect my sleep? I wake up twice on work nights.','I have bloating after some dairy meals. I keep a food diary to discuss at my next visit.','Reason for visit: Bloating and stomach cramps after meals with dairy, getting worse over the past two months\nSymptom timeline: Started about two months ago, now three to four times a week']),
    sampleThread('fictional-community',['Our bus service stops before evening clinics close.','In my neighborhood the pharmacy closes before the night shift ends.','Reported barriers: Transportation\nReported barriers: Pharmacy hours'])
  ])],{type:'application/json'});
}
export async function searchProfileArchive(file,scope=demoScope){
  const source=file?'archive':'sample';
  let skipped=0,conversations=0,passageCount=0;
  const threads=await readChatGPTFile(file||sampleProfileArchive(),{onUnsupported:()=>skipped++});
  const matched=new Map();
  for(const thread of threads){
    if(!thread.activeBranchId){skipped++;continue;}
    let passages;
    try{passages=conversationPassages(thread,scope);}catch{skipped++;continue;}
    conversations++;passageCount+=passages.length;
    for(const fact of extractProfileFacts(passages,source)){
      const key=fact.value.toLowerCase(), byField=matched.get(fact.field)??new Map();
      if(byField.size<8&&!byField.has(key))byField.set(key,fact);
      matched.set(fact.field,byField);
    }
  }
  const lists=[...matched.values()].map(group=>[...group.values()]), facts=[];
  for(let i=0;i<8;i++)for(const group of lists)if(group[i]&&facts.length<80)facts.push(group[i]);
  return {facts,coverage:{conversations,passages:passageCount,skipped,fields:matched.size}};
}
