import { assertScope, conversationPassages, fingerprint, readChatGPTFile } from './sources.mjs';
import { iterateFindings, verifyEvidence } from './review.mjs';

// Aliases retrieve what the speaker wrote. They never assign a diagnosis or fill a missing fact.
const topics = [
  {
    query: /\b(headaches?|migraines?|head pain|head (?:hurts?|aches?|pounds?))\b/,
    match: /\b(headaches?|migraines?|head pain|pain in my head|head (?:hurts?|aches?|pounds?|is pounding|is throbbing))\b/,
    related: /\b(headache diary|symptom (?:log|diary)|pain diary|sleep diary|bedtime|naproxen|acetaminophen|ibuprofen|paracetamol|pain (?:medicine|relief)|cold compress)\b/
  },
  {
    query: /\b(sleep|insomnia|sleepless|bedtime)\b/,
    match: /\b(sleep|insomnia|sleepless|fall asleep|waking up|woke up|bedtime)\b/,
    related: /\b(sleep diary|bedtime|sleep schedule|sleep mask)\b/
  },
  {
    query: /\b(stomach|abdominal|gastrointestinal|nausea|diarrhea)\b/,
    match: /\b(stomach(?:ache)?|abdominal|belly pain|nausea|nauseous|diarrhea)\b/,
    related: /\b(food diary|meal diary|symptom (?:log|diary)|fluid intake)\b/
  },
  {
    query: /\b(allerg(?:y|ies|ic)|rash|hives)\b/,
    match: /\b(allerg(?:y|ies|ic)|rash|hives)\b/,
    related: /\b(allergy tablets?|antihistamine|symptom (?:log|diary))\b/
  }
];
const normalized = text => text.toLowerCase().replace(/[‘’]/g,"'").replace(/\s+/g,' ').trim();
const stopwords = new Set('a an the with and or about for after before morning evening recent new patient my i reason visit symptoms symptom request evaluation of in on at to today problem'.split(' '));
const topicShift = /\b(new topic|switching topics|unrelated|by the way|on another subject|changing the subject)\b/;
const nonclinical = /\b(?:headache|migraine) (?:of|to) (?:debug|build|manage|fix|configure|maintain)|\b(?:code|paperwork|software|project|commute|deployment) (?:is|was|has been) (?:such )?a headache|\b(?:metaphor|song lyrics|screenplay|fictional character|short story about|write (?:a|an) (?:story|poem))\b/;
const firstPerson = /\b(i|my|i'm|i've|i'd|me|mine)\b/;
const otherSubject = /\b(?:my|our) (?:dog|cat|rabbit|dad|mom|father|mother|child|son|daughter|partner|friend|wife|husband)(?:'s)?\b/;
const neutralBridge = /^(ok(?:ay)?|thanks|thank you|sure|of course|yes|no)[.!]?$/;
const action = /\b(?:i (?:tried|took|used|started|stopped|bought|filled|picked up)|consider|try|you (?:can|might|could)|i recommend|i suggest)\b/;
const medicineContext = /\b(medicine|medication|prescription|tablets?|pharmacy|symptom diary)\b/;
const treatmentResult = /\b(?:it|that|they|the medicine) (?:did(?:n't| not) help|helped|made (?:it|things) (?:worse|better)|made no difference)|\bi (?:tried|took|used|did(?:n't| not) (?:fill|take|use|pick up)) (?:it|them|that|the prescription|the medicine)\b/;
const timeContext = /^(?:it (?:started|began|lasted|happens|returns|comes back)|(?:for|about) (?:one|two|three|four|five|six|seven|\d+) (?:hours?|days?|weeks?))\b/;

function queryFor(complaint) {
  if (typeof complaint!=='string' || !complaint.trim() || complaint.length>240) throw new Error('Enter a visit reason of up to 240 characters.');
  const text=normalized(complaint), selected=topics.filter(topic=>topic.query.test(text));
  const words=text.match(/[\p{L}\p{N}]+/gu)?.filter(word=>word.length>2 && !stopwords.has(word)) || [];
  if (!selected.length && !words.length) throw new Error('Enter a specific symptom or reason for the visit.');
  return {
    matches(sentence) {
      if (selected.length) return selected.some(topic=>topic.match.test(sentence));
      const actual=new Set(sentence.match(/[\p{L}\p{N}]+/gu) || []);
      return words.every(word=>actual.has(word));
    },
    related(sentence) {return selected.some(topic=>topic.related.test(sentence));}
  };
}

function order(a,b) {
  return b.score-a.score || String(b.candidate.sourceDate || '').localeCompare(a.candidate.sourceDate || '') ||
    a.candidate.locator.localeCompare(b.candidate.locator) || a.candidate.slot-b.candidate.slot;
}
function rankThread(passages,scope,query,offer) {
  let anchor=-Infinity, matches=0;
  for (const [index,p] of passages.entries()) {
    for (const candidate of iterateFindings([p],scope)) {
      const s=normalized(candidate.quote);
      const direct=query.matches(s);
      if (topicShift.test(s) || nonclinical.test(s) || (otherSubject.test(s) && !/\b(?:should i|i (?:also|have|had|felt|feel))\b/.test(s))) {
        anchor=-Infinity;
        continue;
      }
      const nearby=index-anchor<=3;
      let score=0;
      if (direct && p.speaker==='patient' && (firstPerson.test(s) || s.endsWith('?') ||
          /^(?:morning |daily |persistent |severe |recurring |new )?(?:headaches?|migraines?|stomach pain|rash|hives)\b/.test(s))) {
        anchor=index;
        score=10;
      } else if (direct && nearby) {
        score=p.speaker==='patient'?8:7;
      } else if (nearby && (treatmentResult.test(s) || (p.speaker==='patient' && timeContext.test(s)) ||
          (action.test(s) && (query.related(s) || medicineContext.test(s))))) {
        score=p.speaker==='patient'?6:5;
      } else if (!neutralBridge.test(s)) {
        // A topic change also ends the connection for later sentences in the very same message.
        anchor=-Infinity;
      }
      if (score) {matches++; offer({candidate,passage:p,score});}
    }
  }
  return matches;
}

/**
 * Runs locally, including inside a Web Worker. The result is a bounded review draft.
 * It contains matching excerpts only; callers must review these candidates before invoking makeSubmission.
 */
export async function discoverRelevant(file,scope,{complaint='Morning headaches',limit=12}={}) {
  assertScope(scope);
  if (!Number.isInteger(limit) || limit<1 || limit>30) throw new Error('Choose an excerpt limit between 1 and 30.');
  const query=queryFor(complaint);
  let unsupported=0;
  const threads=await readChatGPTFile(file,{onUnsupported:()=>unsupported++});
  const stats={totalThreads:threads.length+unsupported,scannedThreads:0,skippedThreads:unsupported,matchedThreads:0,totalMatches:0,returnedMatches:0};
  const ranked=[], seen=new Set();
  function offer(hit) {
    const {candidate:c}=hit;
    const identity=fingerprint(JSON.stringify([c.speaker,c.sourceDate,normalized(c.quote)]));
    if (seen.has(identity)) return;
    seen.add(identity);
    stats.totalMatches++;
    if (ranked.length===limit && order(hit,ranked.at(-1))>=0) return;
    ranked.push(hit);
    ranked.sort(order);
    if (ranked.length>limit) ranked.pop();
  }
  // Canonical ordering makes equivalent duplicate quotations resolve to the same locator on reimport.
  threads.sort((a,b)=>a.id.localeCompare(b.id));
  for (const thread of threads) {
    if (!thread.activeBranchId) {stats.skippedThreads++;continue;}
    let passages;
    try {passages=conversationPassages(thread,scope);}
    catch {stats.skippedThreads++;continue;}
    stats.scannedThreads++;
    if (rankThread(passages,scope,query,offer)) stats.matchedThreads++;
  }
  const localEvidence=new Map();
  for (const {passage:p,candidate:c} of ranked) {
    if (!verifyEvidence(c,[p],scope)) throw new Error('A selected excerpt could not be verified against its original message.');
    const matchingText=localEvidence.get(p.id);
    if (matchingText) matchingText.text+='\n'+c.quote;
    else localEvidence.set(p.id,{...p,text:c.quote});
  }
  stats.returnedMatches=ranked.length;
  return {passages:[...localEvidence.values()],candidates:ranked.map(hit=>hit.candidate),stats};
}

function fictionalChat(id,title,messages) {
  const mapping={root:{id:'root',parent:null,message:null}};
  let parent='root';
  for (const [index,[role,text]] of messages.entries()) {
    const key='message-'+(index+1);
    mapping[key]={id:key,parent,message:{id:key,author:{role},create_time:1796148000+index*60,
      content:{content_type:'text',parts:[text]}}};
    parent=key;
  }
  return {id,title,mapping,current_node:parent};
}

export function fictionalExport() {
  const chats=[
    fictionalChat('demo-onset','Fictional visit notes',[
      ['user',"I've had a headache after waking up for about three days."],
      ['assistant','Consider keeping a sleep and headache diary.'],
      ['user','I tried going to bed earlier, but the headaches continued.']
    ]),
    fictionalChat('demo-followup','Fictional pharmacy follow-up',[
      ['user','The pharmacy by my home closes before my shift ends, so I could not pick up my headache prescription.'],
      ['user','I did not fill it or take it.']
    ]),
    fictionalChat('demo-cooking','Fictional recipe',[
      ['user','Can I make a picnic lunch with lentils?'],['assistant','A lentil salad travels well.']
    ]),
    fictionalChat('demo-trip','Fictional travel plans',[
      ['user','I want to visit the art museum on Saturday.'],['assistant','Check its opening hours.']
    ])
  ];
  return new Blob([JSON.stringify(chats)],{type:'application/json'});
}
