import { assertScope, demoScope, sameScope } from './sources.mjs';
import { effectiveCategory } from './review.mjs';

const patient = 'Patient/'+demoScope.personId, encounter = 'Encounter/'+demoScope.encounterId;
const subject = {reference:patient}, encounterRef = {reference:encounter};
export const demoFHIR = {
  resourceType:'Bundle',type:'collection',id:'wardlight-synthetic-chart',meta:{tag:[{system:'urn:wardlight:dataset',code:'synthetic'}]},
  entry:[
    {resource:{resourceType:'Patient',id:demoScope.personId,active:true}},
    {resource:{resourceType:'Encounter',id:demoScope.encounterId,status:'in-progress',class:{system:'http://terminology.hl7.org/CodeSystem/v3-ActCode',code:'AMB'},subject,
      period:{start:'2026-12-03T09:00:00-05:00'},reasonCode:[{text:'Morning headaches'}]}},
    {resource:{resourceType:'MedicationRequest',id:'demo-order-01',status:'active',intent:'order',subject,encounter:encounterRef,
      authoredOn:'2026-12-03',medicationCodeableConcept:{text:'Naproxen'}}},
    {resource:{resourceType:'MedicationStatement',id:'demo-statement-01',status:'active',subject,context:encounterRef,
      dateAsserted:'2026-12-03',medicationCodeableConcept:{text:'Naproxen'}}}
  ]
};
const question = 'The chart lists naproxen. Did you fill the prescription, and did you take it?';
export const followupQuestion = question;
export const followupOptions = ['I did not fill it or take it.','I filled it but did not take it.','I filled it and took it.','I am unsure.','Prefer to skip.'];

// The caller must authorize care access. This adapter serves only the declared synthetic person/visit.
export function chartForVisit(scope,bundle=demoFHIR) {
  assertScope(scope);
  if (!sameScope(scope,demoScope) || !Array.isArray(bundle?.entry)) return [];
  const resources = bundle.entry.map(e=>e.resource).filter(Boolean);
  if (!resources.some(r=>r.resourceType==='Patient' && r.id===scope.personId) ||
      !resources.some(r=>r.resourceType==='Encounter' && r.id===scope.encounterId && r.subject?.reference===patient)) return [];
  const chart = [];
  for (const r of resources) {
    if (r.subject?.reference!==patient || r.status==='entered-in-error') continue;
    const ref = r.resourceType+'/'+r.id;
    if (r.resourceType==='Encounter' && r.id===scope.encounterId) {
      for (const reason of r.reasonCode || []) if (reason.text) chart.push({kind:'visit_reason',label:'Visit reason',value:reason.text,locator:ref,sourceDate:r.period?.start??null});
    }
    if (r.encounter?.reference===encounter && r.resourceType==='MedicationRequest' && r.intent==='order' && r.status==='active')
      chart.push({kind:'medication_order',label:'Prescription order',value:r.medicationCodeableConcept?.text,locator:ref,sourceDate:r.authoredOn??null});
    if (r.context?.reference===encounter && r.resourceType==='MedicationStatement' && r.status==='active')
      chart.push({kind:'medication_record',label:'On chart medication list',value:r.medicationCodeableConcept?.text,locator:ref,sourceDate:r.dateAsserted??null});
  }
  return chart.map(c=>({...c,source:'Synthetic FHIR R4 chart'}));
}
export function buildBrief(record,scope,followup=null) {
  assertScope(scope);
  if (record && !sameScope(record.scope,scope)) throw new Error('Brief outside the assigned visit.');
  if (!record?.grants?.care) return {findings:[],chart:[],followup:null,discrepancies:[]};
  const findings = record.findings.filter(f=>f.purposes.includes('care')), chart = chartForVisit(scope);
  const answer = typeof followup==='string' && followup.trim() ? followup.trim().slice(0,1000) : null;
  const discrepancies = [];
  const mentionsNonuse = answer && /(?:\b(?:not|never|didn't|didn’t|haven't|haven’t)\b.{0,25}\b(?:fill|take|use|start|pick)|unfilled|haven.t taken)/i.test(answer);
  if (mentionsNonuse && chart.some(c=>c.kind==='medication_record')) discrepancies.push({
    label:'Medication list needs reconciliation',chart:'Naproxen is listed as active.',patient:answer,
    value:'Patient-reported nonuse differs from the active medication list. Confirm during the visit.',
    locator:'MedicationStatement/demo-statement-01',status:'Requires clinician review'
  });
  return {findings,chart,followup:chart.some(c=>c.kind==='medication_order')?{
    question,answer,status:answer===followupOptions[4]?'declined':answer?'answered':'unanswered',source:answer?'Patient follow-up':null
  }:null,discrepancies};
}

// This projection leaves identifiers, quotes, dates and all care-only fields in the visit workflow.
export function researchFeatures(record,scope) {
  assertScope(scope);
  if (record && !sameScope(record.scope,scope)) throw new Error('Profile outside the authorized visit.');
  if (!record?.grants?.research) return {consent:false,barriers:[]};
  const approved = record.findings.filter(f=>f.purposes.includes('research') && f.speaker==='patient');
  const themes = new Set();
  for (const f of approved.filter(f=>f.kind==='community_barrier')) {
    if (effectiveCategory(f.value,'patient')!=='community_barrier') continue;
    if (f.tags.includes('pharmacy_access')) themes.add('pharmacy');
    if (f.tags.includes('transportation')) themes.add('transport');
    if (f.tags.includes('food')) themes.add('food');
  }
  return {consent:true,barriers:[...themes].sort()};
}
