#!/usr/bin/env node
// Export broad, aggregate health-need archetypes from Wardlight RPP frame rows.
// Input may be an array or an object with a `people` array. Person IDs are used
// only for de-duplication and never appear in the exported avatar list.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedPeople } from '../src/panel/fixtures.mjs';
import { asOf } from '../src/panel/catalog.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Expected a value after ${name}.`);
  return value;
}

const inputPath = option('--input');
const outputPath = resolve(root, option('--output') ?? 'fixtures/rpp-avatars.json');
const demoPath = resolve(root, option('--demo-output') ?? 'fixtures/rpp-demo-people.json');
const asOfMs = Date.parse(asOf);
const recentVisitMs = 90 * 86_400_000;
const recentLabMs = 30 * 86_400_000;
const needs = {
  headache: { label: 'Headache-related visit', description: 'A recent coded visit reason of headache.' },
  cough: { label: 'Cough-related visit', description: 'A recent coded visit reason of cough.' },
  routine: { label: 'Routine visit', description: 'A recent coded visit reason of routine care.' },
  unknown: { label: 'No recent coded visit reason', description: 'No supported visit reason was recorded in the 90-day window.' },
};
const ageBand = age => {
  if (!Number.isFinite(age)) return 'unknown';
  if (age < 35) return '18-34';
  if (age < 65) return '35-64';
  if (age <= 125) return '65-plus';
  return 'unknown';
};
const category = value => typeof value === 'string' && value.trim() ? value.trim() : 'unknown';

async function loadRows() {
  if (!inputPath) {
    const people = seedPeople(1600);
    await mkdir(dirname(demoPath), { recursive: true });
    await writeFile(demoPath, `${JSON.stringify({
      dataset: 'Wardlight synthetic NYC RPP demo',
      snapshotAt: asOf,
      synthetic: true,
      people,
    }, null, 2)}\n`);
    return { people, source: 'Wardlight deterministic synthetic frame', synthetic: true };
  }
  const parsed = JSON.parse(await readFile(resolve(root, inputPath), 'utf8'));
  const people = Array.isArray(parsed) ? parsed : parsed?.people;
  if (!Array.isArray(people)) throw new Error('Input JSON must be an array or an object with a people array.');
  return { people, source: inputPath, synthetic: parsed?.synthetic === true };
}

function recentVisitNeed(person) {
  const events = Array.isArray(person.visitReason) ? person.visitReason : [];
  const recent = events
    .filter(event => event && Object.hasOwn(needs, event.code) && event.code !== 'unknown')
    .map(event => ({ code: event.code, time: Date.parse(event.date) }))
    .filter(event => Number.isFinite(event.time) && event.time <= asOfMs && event.time >= asOfMs - recentVisitMs)
    .sort((a, b) => b.time - a.time);
  return recent[0]?.code ?? 'unknown';
}

function hasRecentFinalPositiveFlu(person) {
  const latest = new Map();
  for (const result of Array.isArray(person.labResult) ? person.labResult : []) {
    if (!result || result.source !== 'chart' || typeof result.id !== 'string') continue;
    const issued = Date.parse(result.issued);
    if (!Number.isFinite(issued) || issued > asOfMs) continue;
    const previous = latest.get(result.id);
    if (!previous || Number(result.revision) > Number(previous.revision)) latest.set(result.id, result);
  }
  return [...latest.values()].some(result => {
    const date = Date.parse(result.date);
    return result.code === 'influenza-a'
      && ['final', 'corrected'].includes(result.status)
      && result.result === 'positive'
      && Number.isFinite(date) && date <= asOfMs && date >= asOfMs - recentLabMs;
  });
}

function addCount(record, key) {
  record[key] = (record[key] ?? 0) + 1;
}

const { people, source, synthetic } = await loadRows();
const unique = new Map();
let usableRows = 0;
for (const person of people) {
  if (!person || typeof person !== 'object' || Array.isArray(person)) continue;
  usableRows++;
  if (typeof person.id === 'string' && person.id) {
    const prior = unique.get(person.id);
    if (prior) {
      if (JSON.stringify(prior) !== JSON.stringify(person)) {
        throw new Error(`Conflicting RPP rows for participant ${person.id}. Refresh the input snapshot.`);
      }
      continue;
    }
    unique.set(person.id, person);
  } else {
    unique.set(`row-${usableRows}`, person);
  }
}

// RPP avatars describe research-consented participants. Contactability is kept
// as a separate count because a consented person may have no outreach channel.
const consented = [...unique.values()].filter(person => person.consent === true || person.researchConsent === true);
const groups = new Map(Object.keys(needs).map(code => [code, {
  healthNeed: { id: code, ...needs[code] },
  participantCount: 0,
  contactableCount: 0,
  ageBands: {},
  boroughs: {},
  reportedBarriers: { transport: 0, pharmacy: 0, food: 0, other: 0 },
  recentPositiveInfluenzaACount: 0,
}]));

for (const person of consented) {
  const needCode = recentVisitNeed(person);
  const group = groups.get(needCode);
  group.participantCount++;
  addCount(group.ageBands, ageBand(person.age));
  addCount(group.boroughs, category(person.area ?? person.borough));
  const channels = Array.isArray(person.channels) ? person.channels : [];
  if (channels.some(channel => ['email', 'sms', 'call'].includes(channel)) || person.contactable === true) group.contactableCount++;
  if (hasRecentFinalPositiveFlu(person)) group.recentPositiveInfluenzaACount++;
  const barriers = Array.isArray(person.barriers) ? person.barriers : Array.isArray(person.reportedBarriers) ? person.reportedBarriers : [];
  for (const barrier of new Set(barriers.map(category))) {
    addCount(group.reportedBarriers, Object.hasOwn(group.reportedBarriers, barrier) ? barrier : 'other');
  }
}

const avatars = [...groups.entries()].map(([code, group]) => {
  return {
    avatarId: `rpp-need-${code}`,
    label: group.healthNeed.label,
    ...group,
    populationShare: consented.length ? group.participantCount / consented.length : 0,
  };
}).sort((a, b) => b.participantCount - a.participantCount || a.avatarId.localeCompare(b.avatarId));
avatars.forEach((avatar, index) => { avatar.populationRank = index + 1; });

const denominator = consented.length;
const output = {
  schemaVersion: 2,
  title: 'RPP health-need avatars',
  generatedAt: asOf,
  synthetic,
  source,
  method: 'One broad avatar per recent coded visit-reason category (90-day window). Profiles include consented participants; borough, age band, reported barriers, contactability and recent positive influenza A are summaries, not grouping keys. Sorted by participant count.',
  interpretation: 'This is a descriptive synthetic RPP demo, not a forecast. Barrier counts can overlap because participants may report multiple barriers. Association or prediction claims require suitable outcome data and analysis.',
  summary: {
    inputRows: people.length,
    usableRows,
    distinctParticipants: unique.size,
    researchConsentedParticipants: denominator,
    contactableConsentedParticipants: consented.filter(person => (Array.isArray(person.channels) && person.channels.some(channel => ['email', 'sms', 'call'].includes(channel))) || person.contactable === true).length,
    avatars: avatars.length,
    mostRepresentedAvatarId: avatars[0]?.avatarId ?? null,
  },
  avatars,
};

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
process.stdout.write(`Wrote ${avatars.length} health-need avatars covering ${denominator} research-consented participants to ${outputPath}\n`);
