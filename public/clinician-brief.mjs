import {api,badge,btn,cardHead,empty,h,head,panel} from './ui.mjs';
import {sourceName} from './profile-form.mjs';

// Order topics for reading, and order fields so the first saved entry gives the topic's preview.
const topics = [
  {id:'visit',label:'Visit concerns',fields:['visitReason','symptoms','symptomTimeline','clinicalNarrative']},
  {id:'mobility',label:'Injury, mobility and rehabilitation',fields:['rehabilitation']},
  {id:'sleep',label:'Sleep',fields:['sleep']},
  {id:'routines',label:'Daily routines and purchases',fields:['exercise','food','purchases']},
  {id:'medication',label:'Medication and allergies',fields:['medicationUse','medications','medicationOrders','medicationList','allergies']},
  {id:'health',label:'Other health history',fields:['diagnoses','tests','gastrointestinal','headache','healthTags']},
  {id:'work',label:'School, work and finances',fields:['school','employer','occupation','workSchedule','studentStatus','income','economicStrain']},
  {id:'home',label:'Home and household',fields:['city','household','livingSituation','neighborhood','area','streetAddress','familyDynamics','caregiving']},
  {id:'community',label:'Community and access',fields:['communityProblems','barriers','communityInvolvement']},
  {id:'patient',label:'Patient details',fields:['displayName','age','race','ethnicity','gender','language']},
  {id:'other',label:'Additional details',fields:[]},
];
const mobilityWords=/\b(?:achilles|ankle|injur(?:y|ies|ed)|walking boot|rehab(?:ilitation)?|mobility|crutches)\b/i;
const topicByField=new Map(topics.flatMap(topic=>topic.fields.map(field=>[field,topic.id])));
const titleCase=value=>String(value).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]+/g,' ').replace(/^./,c=>c.toUpperCase());
const hasValue=value=>value!==undefined && value!==null && (Array.isArray(value)?value.some(hasValue):String(value).trim()!=='');

function topicId(fact) {
  if(['symptoms','symptomTimeline','clinicalNarrative','healthTags','diagnoses','tests'].includes(fact.field) &&
    mobilityWords.test([].concat(fact.value).join(' ')+' '+(typeof fact.context==='string'?fact.context:''))) return 'mobility';
  return topicByField.get(fact.field) ?? 'other';
}
function recordedValue(value,definition) {
  if(Array.isArray(value)) return value.map(item=>recordedValue(item,definition)).join(', ');
  return definition?.options?.find(option=>option.id===value)?.label ?? String(value);
}
function contextView(value) {
  if(Array.isArray(value)) return h('ul',{},value.map(item=>h('li',{},contextView(item))));
  if(value!==null && typeof value==='object') return h('dl',{class:'brief-metadata'},
    Object.entries(value).filter(([,v])=>hasValue(v)).map(([label,item])=>h('div',{},h('dt',{},titleCase(label)),h('dd',{},contextView(item)))));
  return String(value??'');
}
function factView(fact,definition) {
  const evidence=fact.evidence;
  return h('div',{class:'brief-entry','data-field':fact.field},h('div',{class:'brief-entry-label'},h('strong',{},definition?.label??titleCase(fact.field)),
    badge(sourceName(fact.source),fact.source==='chart'?'blue':'')),h('p',{class:'brief-entry-value'},recordedValue(fact.value,definition)),
    hasValue(fact.context) && h('div',{class:'brief-context'},contextView(fact.context)),
    evidence && h('div',{class:'brief-evidence'},h('strong',{},'Supporting source'),
      evidence.excerpt && h('blockquote',{},evidence.excerpt),
      h('small',{},[evidence.speaker && titleCase(evidence.speaker),evidence.locator,evidence.sourceDate].filter(Boolean).join(' · '))));
}

function savedSummary(profile) {
  const definitions=new Map((profile.catalog??[]).map(d=>[d.id,d]));
  const facts=(profile.facts??[]).filter(f=>hasValue(f.value));
  const chart=(profile.chartFacts??[]).filter(f=>hasValue(f.value) && !facts.some(other=>
    other.source==='chart' && other.field===f.field && other.value===f.value && JSON.stringify(other.context)===JSON.stringify(f.context)));
  const groups=new Map();
  const collected=new Set();
  for(const fact of [...facts,...chart]) {
    collected.add(fact.field);
    const id=topicId(fact);
    if(!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(fact);
  }
  const sections=topics.filter(topic=>groups.has(topic.id)).map(topic=>{
    const list=groups.get(topic.id);
    const lead=topic.fields.map(field=>list.find(f=>f.field===field)).find(Boolean)??list[0];
    const timeline=topic.id==='mobility' && list.find(f=>f.field==='symptomTimeline');
    const rehab=topic.id==='mobility' && list.find(f=>f.field==='rehabilitation');
    const preview=timeline&&rehab?[timeline,rehab]:[lead];
    const sharedSource=preview.every(f=>f.source===lead.source);
    return h('details',{class:'brief-topic','data-topic':topic.id},h('summary',{},
      h('span',{class:'brief-topic-heading'},h('strong',{},topic.label),h('small',{},list.length+' '+(list.length===1?'entry':'entries'))),
      preview.map(f=>h('span',{class:'brief-preview'},recordedValue(f.value,definitions.get(f.field)),
        !sharedSource && h('small',{class:'brief-source'},' · '+sourceName(f.source)))),
      sharedSource && h('small',{class:'brief-source'},sourceName(lead.source))),
      h('div',{class:'brief-topic-body'},list.map(f=>factView(f,definitions.get(f.field)))));
  });
  const unknown=[...definitions.values()].filter(d=>!collected.has(d.id));
  return panel(cardHead(profile.label||'Patient profile','Saved visit profile'),
    sections.length?h('div',{class:'brief-topics'},sections):empty('No saved profile facts','The patient can add details in visit intake.'),
    unknown.length>0 && h('details',{class:'brief-missing'},h('summary',{},'Unrecorded fields ('+unknown.length+')'),
      h('ul',{},unknown.map(d=>h('li',{},d.label)))));
}

export async function briefPage(ctx) {
  const pageHead=()=>head('Visit brief','Clinician workspace · Fictional ambulatory encounter',btn('Pair a phone',ctx.openPair,'secondary','qr'));
  const query=new URLSearchParams(location.hash.split('?')[1]??'');
  const target=query.get('patientId');
  let brief;
  try {
    if(target==='') throw Object.assign(new Error('Empty patient identifier'),{status:404});
    brief=await api('brief'+(target?'?'+new URLSearchParams({patientId:target}):''));
  } catch(error) {
    if(error.status!==404 || target===null) throw error;
    return h('div',{class:'stack'},pageHead(),panel(empty('Visit unavailable','This visit is unavailable in your clinician workspace.')));
  }
  const {profile,findings=[],chart=[],followup}=brief;
  const conflicts=[...(brief.discrepancies??[]).map(d=>({...d,value:d.patient})),...(profile?.conflicts??[])];
  return h('div',{class:'stack'},pageHead(),
    !profile&&!chart.length&&!findings.length&&panel(empty('Awaiting patient profile','Pair a patient device to collect their fictional intake.')),
    conflicts.length>0 && panel(cardHead('Needs reconciliation'),conflicts.map(d=>h('div',{class:'item'},h('h3',{},d.label),
      h('p',{},'Chart · '+d.chart),h('p',{},'Visit account · '+d.value)))),
    profile&&savedSummary(profile),
    findings.length>0 && panel(cardHead('Patient-reviewed findings'),findings.map(f=>h('div',{class:'item'},h('h3',{},f.label),
      h('p',{},f.value),h('details',{},h('summary',{},'View approved source'),h('blockquote',{},f.quote),
        h('small',{},[f.reviewSource,f.speaker,f.source,f.locator,f.sourceDate].filter(Boolean).join(' · ')))))),
    chart.length>0 && panel(cardHead('Chart evidence','Synthetic FHIR R4'),chart.map(c=>h('div',{class:'item'},
      h('h3',{},c.label),h('p',{},c.value),h('small',{},[c.locator,c.sourceDate].filter(Boolean).join(' · '))))),
    followup&&panel(cardHead('Patient follow-up'),h('p',{},followup.question),h('blockquote',{},followup.answer||'Unanswered')));
}
