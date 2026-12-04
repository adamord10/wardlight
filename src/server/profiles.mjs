import { demoScope, chartForVisit, researchFeatures } from '../intake/index.mjs';
import { profileFields, profileSources } from '../intake/profile.mjs';
import { adamDemoId } from '../intake/adam-demo.mjs';
import { demand, digest } from './core.mjs';

const fields=new Map(profileFields.map(field=>[field.id,field]));
const own=(obj,key)=>Object.hasOwn(obj,key);
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const validText=(value,length)=>typeof value==='string'&&value.trim().length>0&&value.length<=length;
const channelIds=['email','sms','call'];
export const patientSources=['entered','seeded','all'];
export const frameTenant=demoScope.tenantId;

export function patientKey(session) {
  const subject=session.actorKey ?? session.hash;
  demand(typeof subject==='string' && subject.length>0,403,'A valid patient identity is required.');
  return 'p-'+digest(JSON.stringify(['wardlight-profile-v1',session.workspace,subject])).slice(0,32);
}
export function visitScope(state,key) {
  return key===state.fixturePatientId || key===demoScope.personId ? demoScope :
    {tenantId:frameTenant,personId:key,encounterId:'v-'+key.slice(2)};
}
export function registerPair(state,key) {
  // A pre-upgrade singleton cannot safely be assigned to a subsequently signed-in user.
  if (!state.fixturePatientId && !state.record) state.fixturePatientId=key;
}
export function patientSlot(state,key,create=false) {
  if(key===demoScope.personId && state.record) return state;
  const existing=state.patientRecords?.[key];
  if(existing) return existing;
  const slot={record:null,followup:null,contact:null,researchProfile:null,processed:{},profileVersion:0};
  if(create) {(state.patientRecords ??= {})[key]=slot}
  return slot;
}
const acceptedOption=(field,value)=>{
  if(typeof value!=='string') return null;
  const text=value.trim().toLowerCase();
  return fields.get(field)?.options?.find(option=>option.id===text || option.label.toLowerCase()===text)?.id ?? null;
};
function contextValue(value,depth=0) {
  demand(depth<=4,422,'Context is nested too deeply.');
  if(value===null || typeof value==='boolean' || (typeof value==='number'&&Number.isFinite(value)))return value;
  if(typeof value==='string') {demand(value.length<=2000,422,'Shorten the context to 2,000 characters.');return value.trim()}
  if(Array.isArray(value)){demand(value.length<=32,422,'Too many context entries.');return value.map(v=>contextValue(v,depth+1))}
  demand(plain(value)&&Object.keys(value).length<=24,422,'Provide a short context object or text.');
  for(const key of Object.keys(value))demand(validText(key,64)&&!['__proto__','constructor','prototype'].includes(key),422,'Invalid context field.');
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,contextValue(v,depth+1)]));
}
export function normalizeProfileFacts(facts,chartFacts=[]) {
  demand(Array.isArray(facts)&&facts.length<=160&&JSON.stringify(facts).length<=160_000,422,'Share up to 160 short profile facts.');
  return facts.map(fact=>{
    demand(plain(fact)&&Object.keys(fact).every(k=>['field','value','source','context','evidence'].includes(k))&&fields.has(fact.field)&&profileSources.includes(fact.source),422,'Choose a supported profile field and source.');
    if(fact.source==='chart'){
      const trusted=chartFacts.find(item=>item.field===fact.field&&item.value===fact.value);
      demand(trusted,422,'Chart values must match a verified chart entry for this patient.');
      return trusted;
    }
    const field=fields.get(fact.field);
    let value=fact.value;
    if(field.type==='number'){
      if(typeof value==='string' && /^\d{1,3}$/.test(value.trim()))value=Number(value);
      demand(Number.isInteger(value)&&value>=0&&value<=125,422,'Enter a valid age or leave it unknown.');
    }else if(field.type==='multi'){
      const list=Array.isArray(value)?value:[value];
      demand(list.length>0&&list.length<=30&&list.every(v=>validText(v,1000)),422,'Provide up to 30 short values.');
      value=[...new Set(list.map(v=>v.trim()))];
    }else {demand(validText(value,1000),422,'Enter a short value or leave this field unknown.'); value=value.trim()}
    const context=contextValue(fact.context ?? '');
    demand(JSON.stringify(context).length<=4096,422,'Shorten the supporting context.');
    const out={field:field.id,value,context,source:fact.source};
    if(fact.evidence!=null){
      const e=fact.evidence;
      demand(plain(e)&&['patient','assistant'].includes(e.speaker)&&validText(e.excerpt,1200)&&validText(e.locator,512)&&
        (e.sourceDate==null||validText(e.sourceDate,64)),422,'Provide a source speaker, excerpt and locator.');
      out.evidence={speaker:e.speaker,excerpt:e.excerpt,locator:e.locator,sourceDate:e.sourceDate??null};
    }
    return out;
  });
}
function chartForProfile(state,key) {
  const mapping={medication_order:'medicationOrders',medication_record:'medicationList'};
  return chartForVisit(visitScope(state,key)).filter(row=>own(mapping,row.kind)).map(row=>({field:mapping[row.kind],value:row.value,
    context:{locator:row.locator,sourceDate:row.sourceDate,description:row.label},source:'chart'}));
}
export function effectiveGrants(slot) {
  return Object.fromEntries(['care','research'].map(p=>[p,slot.denied?.[p]!==true&&
    slot.profile?.grants?.[p]!==false&&slot.record?.grants?.[p]!==false]));
}
const first=(facts,name)=>facts.find(f=>f.field===name)?.value ?? null;
const values=(facts,name)=>facts.filter(f=>f.field===name).flatMap(f=>[].concat(f.value));
function legacyFacts(slot) {
  return (slot.record?.findings??[]).filter(f=>f.purposes.includes('care')).map(f=>({
    field:'clinicalNarrative',value:f.value,context:f.label,source:f.reviewSource==='Patient correction'||f.source==='Direct answer'?'patient':f.speaker==='assistant'?'chatgpt':'archive',
    evidence:{speaker:f.speaker,excerpt:f.quote,locator:f.locator,sourceDate:f.sourceDate},
  }));
}
function detail(id,source,facts,chartFacts,meta) {
  const used=new Set([...facts,...chartFacts].map(f=>f.field));
  const conflicts=[];
  for(const chart of chartFacts){
    const entered=facts.find(f=>f.field===chart.field&&f.source!=='chart'&&f.value!==chart.value);
    if(entered)conflicts.push({field:chart.field,label:fields.get(chart.field).label,chart:chart.value,value:entered.value});
  }
  const chartMed=chartFacts.find(f=>f.field==='medicationList');
  for(const use of facts.filter(f=>f.field==='medicationUse' && /\b(?:did not|never|didn't|not taking|not taken)\b/i.test(f.value))){
    if(chartMed && (String(use.value).toLowerCase().includes(chartMed.value.toLowerCase()) ||
        JSON.stringify(use.context).toLowerCase().includes(chartMed.value.toLowerCase())))conflicts.push({field:use.field,label:'Medication use needs reconciliation',chart:chartMed.value,value:use.value});
  }
  return {id,source,label:first(facts,'displayName')|| (source==='entered'?'Entered patient '+id.slice(-6):'Sample patient '+id.slice(-5)),
    ...meta,facts,chartFacts,catalog:profileFields,unknownFields:profileFields.filter(f=>!used.has(f.id)).map(f=>f.id),
    conflicts,tags:values(facts,'healthTags'),issues:[...values(facts,'communityProblems'),...values(facts,'barriers')],age:first(facts,'age'),area:first(facts,'area'),
    visitReason:first(facts,'visitReason')??first(chartFacts,'visitReason'),factCount:facts.length};
}
export function enteredDetail(state,key,slot=patientSlot(state,key)) {
  const facts=slot.profile?.facts??legacyFacts(slot);
  const fixture=slot.profile?.fixture;
  return detail(key,'entered',facts,fixture?[]:chartForProfile(state,key),{...(fixture?{fixture}:{}),version:slot.profileVersion??0,updatedAt:slot.updatedAt??null,
    grants:effectiveGrants(slot),contact:slot.contact??null});
}
export function saveProfile(state,key,body) {
  demand(plain(body)&&Object.keys(body).every(k=>['facts','expectedVersion','idempotencyKey','grants','contact','fixture'].includes(k))&&
    (body.fixture===undefined||body.fixture===adamDemoId),422,'Invalid profile submission.');
  const slot=patientSlot(state,key,true),version=slot.profileVersion??0;
  const receipt=body.idempotencyKey;
  if(receipt!==undefined)demand(validText(receipt,128)&&/^[a-zA-Z0-9._-]+$/.test(receipt),422,'Invalid profile submission key.');
  const hash=digest(JSON.stringify(body));
  if(receipt && (slot.profileReceipts??[]).some(r=>r.key===receipt)){
    demand(slot.profileReceipts.find(r=>r.key===receipt).digest===hash,409,'This submission key was already used.');
    return enteredDetail(state,key,slot);
  }
  demand(Number.isInteger(body.expectedVersion)&&body.expectedVersion===version,409,'This profile changed. Refresh before saving.');
  const fixture=slot.profile?.fixture??body.fixture;
  const facts=normalizeProfileFacts(body.facts,fixture?[]:chartForProfile(state,key));
  const grants=effectiveGrants(slot);
  if(body.grants!==undefined){
    demand(plain(body.grants)&&typeof body.grants.care==='boolean'&&typeof body.grants.research==='boolean',422,'Invalid sharing choices.');
    for(const p of ['care','research']) grants[p]=grants[p]&&body.grants[p];
  }
  if(body.contact!==undefined){
    demand(body.contact===null||body.contact==='none'||channelIds.includes(body.contact),422,'Invalid recontact channel.');
    slot.contact=channelIds.includes(body.contact)?body.contact:null;
  }
  slot.profile={facts,grants,...(fixture?{fixture}:{})};slot.profileVersion=version+1;slot.updatedAt=new Date().toISOString();
  if(receipt)(slot.profileReceipts??=[]).push({key:receipt,digest:hash});
  return enteredDetail(state,key,slot);
}
export function entries(state) {
  const rows=Object.entries(state.patientRecords??{}).filter(([,slot])=>slot.profile||slot.record);
  if(state.record)rows.push([demoScope.personId,state]);
  return rows;
}
export function seededDetail(row) {
  const facts=[];
  function add(field,value,context='Deterministic synthetic frame'){if(value!=null&&(!Array.isArray(value)||value.length))facts.push({field,value,context,source:'sample'})}
  for(const [field,value] of Object.entries({age:row.age,area:row.area,income:row.income,studentStatus:row.student,workSchedule:row.shift,barriers:row.barriers}))add(field,value);
  for(const event of row.visitReason??[])add('visitReason',event.code,{date:event.date});
  for(const lab of row.labResult??[])add('tests',lab.code+' · '+lab.result,{status:lab.status,date:lab.date,issued:lab.issued,revision:lab.revision});
  return detail(row.id,'seeded',facts,[],{version:1,updatedAt:null,grants:{care:true,research:row.consent},contact:null});
}
export function directory(state,people,source,query) {
  const entered=entries(state).filter(([,slot])=>effectiveGrants(slot).care);
  const counts={entered:entered.length,seeded:people.length,all:entered.length+people.length};
  const search=(query.get('q')??'').trim().toLowerCase();
  demand(search.length<=160,422,'Shorten the directory search.');
  function number(key,fallback,min,max){
    const raw=query.get(key);if(raw===null)return fallback;
    const n=Number(raw);demand(Number.isInteger(n)&&n>=min&&n<=max,422,'Invalid directory page.');return n;
  }
  const limit=number('limit',25,1,250),offset=number('offset',0,0,1_000_000);
  const rows=[];
  function add(profile) {
    const {id,label,age,area,visitReason,tags,issues,source,factCount,updatedAt}=profile;
    if(search&&![id,label,age,area,visitReason,...tags,...issues].some(v=>String(v??'').toLowerCase().includes(search)))return;
    rows.push({id,label,age,area,visitReason,tags,issues,source,factCount,updatedAt});
  }
  if(source!=='seeded')for(const [id,slot] of entered)add(enteredDetail(state,id,slot));
  if(source!=='entered')for(const row of people)add(seededDetail(row));
  rows.sort((a,b)=>(b.updatedAt??'').localeCompare(a.updatedAt??'')||a.id.localeCompare(b.id));
  return {patients:rows.slice(offset,offset+limit),total:rows.length,counts,offset,limit};
}
const tagWords={pharmacy:/pharmac|prescription access/i,transport:/transport|transit|\bbus\b/i,food:/food|grocer/i,
  housing:/hous|rent|mold/i,appointments:/appointment|waitlist/i,safety:/safety|violence/i,environment:/pollution|air quality|environment/i};
export function enteredFrame(state,key,slot) {
  const consent=effectiveGrants(slot).research && !state.withdrawn.includes(key);
  if(!consent)return {id:key,tenantId:frameTenant,consent:false,channels:[],age:null,area:null,barriers:[],labResult:[],visitReason:[]};
  const facts=slot.profile?.facts??[];
  const usePriorVisit=!slot.profile?.fixture;
  const legacy=slot.record&&usePriorVisit?researchFeatures(slot.record,visitScope(state,key)):{barriers:[]};
  const barriers=new Set(legacy.barriers);
  for(const raw of values(facts,'barriers')){const category=acceptedOption('barriers',raw);if(category)barriers.add(category)}
  for(const issue of values(facts,'communityProblems')){
    for(const part of issue.split(/[.,;!?]|\b(?:but|however)\b/i)){
      const clause=part.trim();
      if(/^(none|unknown|declined)\b/i.test(clause) || /\b(?:no(?:\s+[\w'-]+){0,3}\s+(?:issues?|problems?|concerns?|barriers?|difficulty|trouble)|not a concern)\b/i.test(clause))continue;
      for(const [tag,re] of Object.entries(tagWords))if(re.test(clause))barriers.add(tag);
    }
  }
  const priorDemographics=usePriorVisit?slot.researchProfile:null;
  const area=acceptedOption('area',first(facts,'area'))??priorDemographics?.area??null;
  const age=first(facts,'age')??priorDemographics?.age??null;
  const visitReason=[];
  for(const fact of facts.filter(f=>f.field==='visitReason')){
    const text=fact.value.toLowerCase().trim(), code={headache:'headache',headaches:'headache',cough:'cough',routine:'routine','routine visit':'routine'}[text];
    const date=fact.context?.date??fact.context?.eventDate;
    if(typeof code==='string'&&typeof date==='string'&&Number.isFinite(Date.parse(date)))visitReason.push({code,date});
  }
  return {id:key,tenantId:frameTenant,consent,channels:slot.contact?[slot.contact]:[],age,area,
    income:acceptedOption('income',first(facts,'income')),shift:acceptedOption('workSchedule',first(facts,'workSchedule')),
    student:acceptedOption('studentStatus',first(facts,'studentStatus')),barriers:[...barriers],labResult:[],visitReason};
}
