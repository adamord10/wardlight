// Adapted from Roloe src/checks.mjs and src/overlap.mjs. See THIRD-PARTY.md.
import { assertScope, sameScope, fingerprint } from './sources.mjs';

const normalize = s => String(s ?? '').toLowerCase().replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/\s+/g,' ').trim();
const categories = {
  symptom_report: ['Symptom timeline','care'],
  action_response: ['What was tried','care'],
  received_advice: ['Advice received','care'],
  family_purchase: ['Family purchase','care'],
  patient_question: ['Patient question','care'],
  assistant_statement: ['Assistant statement','care'],
  patient_statement: ['Patient statement','care'],
  community_barrier: ['Community concern','research'],
  personal_context: ['Self-reported context','research']
};
export const questionSets = Object.freeze({
  care: ['What symptoms did you notice, and when?', 'What advice did you receive?', 'What did you actually try or buy? Who was it for?', 'What changed afterward?'],
  research: ['What personal context do you choose to share?', 'Have you experienced a community barrier? Where, when, and how did it affect you?']
});
export const assistantPrompt = `I am preparing a fictional hospital visit demo. Use only the synthetic conversation I select in this chat. Answer these two sets separately.

Visit care: What symptoms, timing, questions, advice, purchases, actions actually tried, and outcomes are explicitly described? Distinguish a question, another person's experience, advice, and an action I report taking.

Optional community research: What work, schedule, or community barriers did I explicitly choose to describe? Do not infer race, income, diagnoses, or family circumstances.

For each item, quote its exact source sentence, identify its original speaker, and say when the information is unknown. An assistant's summary will be reviewed as assistant text. I will copy only the excerpts I choose into the visit form.`;

function clearlyDescribesBarrier(s) {
  if (/\b(no (?:longer|issues?|problems?|difficulty|barriers?)|(?:not|never|doesn't|didn't|isn't) (?:close|closing|early|difficult|a (?:problem|barrier))|was (?:resolved|fixed)|has been (?:resolved|fixed))\b/.test(s)) return false;
  return /\b(pharmacy|bus|transit|housing|clinic|appointments|grocer(?:y|ies))\b/.test(s) &&
    /\b(clos(?:e[sd]?|ing)|before my shift|after my shift|unavailable|barrier|cannot reach|can't reach|couldn't get|could not get|difficulty|no bus)\b/.test(s);
}
export function effectiveCategory(text,speaker) {
  const s = normalize(text);
  if (speaker === 'assistant') return /^(consider|you (?:could|can|might)|try |i (?:suggest|recommend))/.test(s) ? 'received_advice' : 'assistant_statement';
  if (/\b(my (?:dad|father|mother|mom|partner|sister|brother|child))\b.{0,60}\b(bought|purchased|paid for)\b/.test(s)) return 'family_purchase';
  if (s.endsWith('?')) return 'patient_question';
  if (clearlyDescribesBarrier(s)) return 'community_barrier';
  if (/^i (?:work|am a student|am a caregiver|earn|live with|work rotating shifts)\b/.test(s)) return 'personal_context';
  if (/\b(i (?:tried|took|filled|used|bought|didn't fill|did not fill|didn't take|did not take))\b/.test(s)) return 'action_response';
  if (/\b(headache|headaches|pain|stomachache|nausea|rash|sleep)\b/.test(s) && /\b(i|i've|my)\b/.test(s)) return 'symptom_report';
  return 'patient_statement';
}

function tagsFor(text) {
  const s = normalize(text);
  return Object.entries({
    headache:/\bheadaches?\b/, sleep:/\b(sleep|bedtime|waking)\b/, food:/\b(food|foods|meal|groceries)\b/,
    allergy:/\ballerg(?:y|ies|ic)\b/, gastrointestinal:/\b(stomach|nausea|diarrhea|gastrointestinal)\b/,
    pharmacy_access:/\bpharmacy\b/, transportation:/\b(bus|transit)\b/
  }).filter(([,re])=>re.test(s)).map(([tag])=>tag);
}
function describe(speaker,sourceDate,kind,source) {
  if (source==='ChatGPT context') return 'ChatGPT supplied this context. The original speaker and underlying messages were not independently verified.';
  if (kind==='assistant_statement') return 'Assistant-authored text. Original evidence was not supplied with this statement.';
  if (kind==='received_advice') return 'Advice in the conversation. Whether it was followed requires patient confirmation.';
  if (kind==='family_purchase') return 'The purchase concerns a family member.';
  return sourceDate ? 'Patient report. Message date and event date may differ.' : 'Patient report. Source date unknown.';
}
function draftId(passageId, slot) { return 'f-' + fingerprint(JSON.stringify([passageId,slot])); }
function* excerptWindows(sentence) {
  let offset=0;
  while (offset<sentence.length) {
    const window=sentence.slice(offset,offset+400);
    let size=window.length;
    if (offset+size<sentence.length) {
      const wordBoundary=window.search(/\s+\S*$/u);
      if (wordBoundary>=200) size=wordBoundary;
      if (/[\uD800-\uDBFF]/.test(window[size-1])) size--;
    }
    const excerpt=window.slice(0,size).trim();
    if (excerpt) yield excerpt;
    offset+=size;
    while (/\s/u.test(sentence.charAt(offset)) && offset<sentence.length) offset++;
  }
}

export function* iterateFindings(passages,scope) {
  assertScope(scope);
  for (const p of passages) {
    if (!sameScope(p,scope)) throw new Error('A passage is outside this visit.');
    if (!['assistant','patient'].includes(p.speaker)) throw new Error('Unrecognized message author.');
    let slot = -1;
    for (const match of p.text.matchAll(/[^.!?\n]+[.!?]*/gu)) {
      slot++;
      const quote = match[0].trim();
      if (!quote) continue;
      let part=0;
      for (const excerpt of excerptWindows(quote)) {
        // Preserve original sentence identifiers. Extra windows have a disjoint range for this 64 MiB adapter.
        const location=part===0 ? slot : 2**41 + slot*524288 + part;
        const kind = effectiveCategory(excerpt,p.speaker), [label,purpose] = categories[kind];
        yield {id:draftId(p.id,location),slot:location,passageId:p.id,contentVersion:p.contentVersion,kind,label,purpose,
          value:excerpt,quote:excerpt,speaker:p.speaker,source:p.source,sourceDate:p.sourceDate,locator:p.locator,
          uncertainty:describe(p.speaker,p.sourceDate,kind,p.source),tags:tagsFor(excerpt)};
        part++;
      }
    }
  }
}
export function proposeFindings(passages,scope) { return [...iterateFindings(passages,scope)]; }

export function searchPassages(passages,scope,query,limit=6) {
  assertScope(scope);
  const tokens = s=>new Set(normalize(s).match(/[\p{L}\p{N}]+/gu) || []);
  const requested = tokens(query);
  return passages.filter(p=>sameScope(p,scope)).map(p=>{
    const words = tokens(p.text);
    return {p,score:[...requested].filter(word=>words.has(word)).length};
  }).filter(hit=>hit.score>0).sort((a,b)=>b.score-a.score || a.p.id.localeCompare(b.p.id)).slice(0,Math.min(20,Math.max(0,limit))).map(hit=>hit.p);
}
export function verifyEvidence(candidate,passages,scope) {
  const p = passages.find(row=>row.id===candidate.passageId && sameScope(row,scope));
  const quote = normalize(candidate.quote);
  return !!(p && p.speaker===candidate.speaker && p.locator===candidate.locator && p.sourceDate===candidate.sourceDate && p.contentVersion===candidate.contentVersion &&
    p.source===candidate.source && quote && quote.length<=400 && normalize(p.text).includes(quote));
}
function validGrants(grants) {
  if (!grants || typeof grants.care!=='boolean' || typeof grants.research!=='boolean') throw new Error('Care and research require separate sharing choices.');
  return {care:grants.care,research:grants.research};
}

// The sole export path from local passage review. Sends selected text only after explicit approval.
export function makeSubmission({scope,passages,candidates,decisions,grants,expectedVersion=0,idempotencyKey}) {
  assertScope(scope);
  const approvedGrants = validGrants(grants), findings = [];
  for (const c of candidates) {
    const decision = decisions?.[c.id];
    if (!decision || ['skip','reject'].includes(decision.action)) continue;
    if (!['accept','edit'].includes(decision.action)) throw new Error('Choose a review action.');
    const purposes = decision.purposes || [c.purpose];
    if (!Array.isArray(purposes) || purposes.some(x=>!['care','research'].includes(x))) throw new Error('Unknown sharing purpose.');
    const approvedPurposes = [...new Set(purposes.filter(p=>approvedGrants[p]))].sort();
    if (!approvedPurposes.length) continue;
    if (!verifyEvidence(c,passages,scope)) throw new Error('The source could not be verified. Select an excerpt again.');
    findings.push({id:c.id,slot:c.slot,passageId:c.passageId,contentVersion:c.contentVersion,kind:c.kind,
      value:decision.action==='edit' ? decision.value : c.value,quote:c.quote,speaker:c.speaker,
      source:c.source,sourceDate:c.sourceDate,locator:c.locator,purposes:approvedPurposes,action:decision.action});
  }
  const payload = {scope:{tenantId:scope.tenantId,personId:scope.personId,encounterId:scope.encounterId},
    expectedVersion,idempotencyKey,grants:approvedGrants,findings};
  validateSubmission(payload,scope);
  return payload;
}

function fail(message,status=400) { const err = new Error(message); err.status=status; throw err; }
function onlyKeys(obj,allowed) {
  if (obj===null || typeof obj!=='object' || Array.isArray(obj) || Object.keys(obj).some(key=>!allowed.includes(key))) fail('Unexpected data in the selected-excerpt request.');
}
const isString = (s,max) => typeof s==='string' && s.trim().length>0 && s.length<=max;
function validateSubmission(body,scope) {
  onlyKeys(body,['scope','expectedVersion','idempotencyKey','grants','findings']);
  onlyKeys(body.scope,['tenantId','personId','encounterId']);
  if (!sameScope(body.scope,scope)) fail('This submission belongs to a different visit.',403);
  if (!isString(body.idempotencyKey,128) || !/^[a-z0-9_.-]+$/i.test(body.idempotencyKey)) fail('Missing or invalid import idempotency key.');
  if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion<0) fail('Missing or invalid review version.');
  onlyKeys(body.grants,['care','research']);
  const grants = validGrants(body.grants);
  if (!Array.isArray(body.findings) || body.findings.length>100) fail('Approve at most 100 findings at a time.');
  const seen = new Set();
  for (const f of body.findings) {
    onlyKeys(f,['id','slot','passageId','contentVersion','kind','value','quote','speaker','source','sourceDate','locator','purposes','action']);
    if (!Number.isSafeInteger(f.slot) || f.slot<0 || !/^p-[a-f\d]{16}$/.test(f.passageId) || f.id!==draftId(f.passageId,f.slot) ||
        seen.has(f.id) || !/^[a-f\d]{16}$/.test(f.contentVersion)) fail('Invalid or repeated source identity.');
    seen.add(f.id);
    if (!Object.hasOwn(categories, f.kind) || !['assistant','patient'].includes(f.speaker) || !['ChatGPT export','ChatGPT context','Selected text','Synthetic conversation','Direct answer'].includes(f.source) ||
        !isString(f.locator,512) || !isString(f.quote,400) || !isString(f.value,1000) || !['accept','edit'].includes(f.action)) fail('Invalid approved finding.');
    const id = 'p-' + fingerprint(JSON.stringify([scope.tenantId,scope.personId,scope.encounterId,f.source,f.locator]));
    if (id!==f.passageId || (f.source==='ChatGPT context' && (f.speaker!=='assistant' || f.sourceDate!==null)) ||
        f.kind!==effectiveCategory(f.quote,f.speaker) || (f.action==='accept' && f.value!==f.quote)) fail('Source attribution or value changed. Review the excerpt again.');
    if (f.sourceDate!==null && (!isString(f.sourceDate,32) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(f.sourceDate) || isNaN(Date.parse(f.sourceDate)))) fail('Invalid source date.');
    if (!Array.isArray(f.purposes) || !f.purposes.length || f.purposes.length>2 || new Set(f.purposes).size!==f.purposes.length ||
        f.purposes.some(p=>!['care','research'].includes(p) || !grants[p])) fail('The approved purposes do not match current grants.');
  }
}

// Run inside one persistence transaction. The server supplies trustedScope from the paired visit.
export function applyReview(prior,body,trustedScope) {
  assertScope(trustedScope);
  validateSubmission(body,trustedScope);
  if (prior && !sameScope(prior.scope,trustedScope)) fail('Record outside this visit.',403);
  const record = structuredClone(prior || {scope:body.scope,version:0,grants:{care:false,research:false},findings:[],history:[],receipts:[]});
  const digest = fingerprint(JSON.stringify(body));
  const received = record.receipts.find(r=>r.key===body.idempotencyKey);
  if (received) {
    if (received.digest!==digest) fail('This import key was already used for a different review.',409);
    return record;
  }
  if (body.expectedVersion!==record.version) fail('The visit changed. Refresh the review before saving.',409);
  const version = record.version+1;
  // A withdrawn grant stays absent when the patient imports an already-reviewed source again.
  for (const f of record.findings) f.purposes = f.purposes.filter(p=>body.grants[p]);
  for (const input of body.findings) {
    const previous = record.findings.find(f=>f.id===input.id);
    if (previous?.action==='edit' && previous.contentVersion===input.contentVersion && input.action==='accept') continue;
    if (previous && previous.contentVersion!==input.contentVersion && record.history.some(f=>f.id===input.id && f.contentVersion===input.contentVersion)) continue;
    if (previous && previous.contentVersion===input.contentVersion && previous.value===input.value && previous.action===input.action) continue;
    const next = {...input, purposes:previous?input.purposes.filter(p=>previous.purposes.includes(p)):input.purposes,
      label:categories[input.kind][0],tags:tagsFor(input.value),reviewSource:input.action==='edit'?'Patient correction':'Patient confirmation',
      uncertainty:describe(input.speaker,input.sourceDate,input.kind,input.source),version,supersedes:previous?.version || null};
    if (previous) {
      record.history.push(previous);
      record.findings[record.findings.indexOf(previous)] = next;
    } else record.findings.push(next);
  }
  record.grants = {...body.grants};
  record.version=version;
  record.receipts.push({key:body.idempotencyKey,digest,version});
  return record;
}
