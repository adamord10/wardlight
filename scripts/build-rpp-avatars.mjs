#!/usr/bin/env node
// Publish aggregate health-need archetypes from one explicitly synthetic RPP snapshot.
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { seedPeople } from '../src/panel/fixtures.mjs';
import { asOf, dimensions } from '../src/panel/catalog.mjs';
import { categoriesFor, dimensionFor, unknown } from '../src/panel/rules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: options } = parseArgs({ options: {
  input: { type: 'string' }, output: { type: 'string' }, 'demo-output': { type: 'string' },
  synthetic: { type: 'boolean', default: false },
} });
const inputPath = options.input === undefined ? null : resolve(root, options.input);
const outputPath = resolve(root, options.output ?? 'fixtures/rpp-avatars.json');
const demoPath = resolve(root, options['demo-output'] ?? 'fixtures/rpp-demo-people.json');
const day = 86_400_000;
const ageDimension = dimensionFor(dimensions, 'age', 'balanceable');
const areaDimension = dimensionFor(dimensions, 'area', 'balanceable');
const barrierDimension = dimensionFor(dimensions, 'barriers', 'balanceable');
const areaKeys = new Map(areaDimension.categories.flatMap(({ id, label }) =>
  [[id.toLowerCase(), id], [label.toLowerCase(), id]]));
const barrierKeys = new Set(barrierDimension.categories.map(c => c.id));
const needs = {
  headache: { label: 'Headache-related visit', description: 'A recent coded visit reason of headache.' },
  cough: { label: 'Cough-related visit', description: 'A recent coded visit reason of cough.' },
  routine: { label: 'Routine visit', description: 'A recent coded visit reason of routine care.' },
  unknown: { label: 'No recent coded visit reason', description: 'No supported visit reason was recorded in the 90-day window.' },
};

async function pathIdentity(path) {
  try {
    const entry = await stat(path, { bigint: true });
    return { name: await realpath(path), inode: entry.ino, device: entry.dev };
  } catch (error) {
    const parentPath = dirname(path);
    if (error.code !== 'ENOENT' || parentPath === path) throw error;
    const parent = await pathIdentity(parentPath);
    return { name: resolve(parent.name, relative(parentPath, path)) };
  }
}

async function ensureDistinctPaths(paths) {
  const identities = await Promise.all(paths.map(pathIdentity));
  for (const [index, here] of identities.entries()) {
    for (const there of identities.slice(0, index)) {
      if (relative(here.name, there.name) === '' ||
          (here.inode && here.inode === there.inode && here.device === there.device)) {
        throw new Error('Input and output files must have distinct paths.');
      }
    }
  }
}

function snapshotTime(value) {
  const pattern = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2}))?$/;
  const millis = typeof value === 'string' && pattern.test(value) ? Date.parse(value) : NaN;
  const date = Number.isFinite(millis) && new Date(value.slice(0, 10) + 'T00:00:00Z');
  if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.slice(0, 10)) {
    throw new Error('snapshotAt must be a valid ISO date or timestamp with a time zone.');
  }
  return value;
}

async function loadSnapshot() {
  if (!inputPath) return { people: seedPeople(1600), snapshotAt: asOf, source: 'Wardlight deterministic synthetic frame' };
  const input = JSON.parse(await readFile(inputPath, 'utf8'));
  const bareArray = Array.isArray(input);
  const people = bareArray ? input : input?.people;
  if (!Array.isArray(people)) throw new Error('Input JSON must contain a people array.');
  if (bareArray ? !options.synthetic : input.synthetic !== true) {
    throw new Error('The pilot accepts synthetic data only. Set synthetic: true on the snapshot or use --synthetic for a bare array.');
  }
  return { people, snapshotAt: snapshotTime(Object.hasOwn(input, 'snapshotAt') ? input.snapshotAt : asOf),
    tenant: tenantOf(input), source: 'Imported synthetic RPP snapshot' };
}

const validId = id => typeof id === 'string' && id.length > 0 && id === id.trim();
function tenantOf(row) {
  const names = ['tenantId', 'tenant_id'].filter(key => Object.hasOwn(row, key));
  if (!names.length) return undefined;
  if (names.some(key => !validId(row[key]) || row[key] !== row[names[0]])) throw new Error('Invalid or conflicting tenant identifier.');
  return row[names[0]];
}

function uniqueParticipants(rows, snapshotTenant) {
  const unique = new Map();
  const scopes = new Set();
  for (const person of rows) {
    if (!person || typeof person !== 'object' || Array.isArray(person) || !validId(person.id)) {
      throw new Error('Every participant must have a valid stable string ID.');
    }
    const tenant = tenantOf(person) ?? snapshotTenant;
    scopes.add(tenant);
    if (scopes.size > 1 || (snapshotTenant !== undefined && snapshotTenant !== tenant)) {
      throw new Error('Each RPP snapshot must contain a single tenant.');
    }
    const prior = unique.get(person.id);
    if (prior && !isDeepStrictEqual(prior, person)) throw new Error('Conflicting rows for one participant. Refresh the input snapshot.');
    if (!prior) unique.set(person.id, person);
  }
  return unique;
}

function recentVisitNeed(person, asOfMs) {
  let latestTime = -Infinity;
  let latestCode = unknown;
  for (const event of Array.isArray(person.visitReason) ? person.visitReason : []) {
    if (!event || typeof event.code !== 'string' || !Object.hasOwn(needs, event.code) || event.code === unknown) continue;
    const time = typeof event.date === 'string' ? Date.parse(event.date) : NaN;
    if (!Number.isFinite(time) || time < asOfMs - 90 * day || time > asOfMs) continue;
    if (time > latestTime || (time === latestTime && event.code < latestCode)) {
      latestTime = time;
      latestCode = event.code;
    }
  }
  return latestCode;
}

function hasRecentFinalPositiveFlu(person, asOfMs) {
  const latest = new Map();
  for (const result of Array.isArray(person.labResult) ? person.labResult : []) {
    if (!result || result.source !== 'chart' || !validId(result.id) || typeof result.issued !== 'string') continue;
    const issued = Date.parse(result.issued);
    if (!Number.isFinite(issued) || issued > asOfMs) continue;
    const revision = result.revision ?? 0;
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('A chart result has an invalid revision.');
    const previous = latest.get(result.id);
    if (!previous || revision > previous.revision) {
      latest.set(result.id, { revision, result, ambiguous: false });
    } else if (revision === previous.revision &&
               ['code', 'result', 'status', 'date'].some(field => previous.result[field] !== result[field])) {
      previous.ambiguous = true;
    }
  }
  let positive = false;
  for (const { result, ambiguous } of latest.values()) {
    if (ambiguous) throw new Error('Conflicting chart results share the same latest revision.');
    const date = typeof result.date === 'string' ? Date.parse(result.date) : NaN;
    if (result.code === 'influenza-a' && ['final', 'corrected'].includes(result.status) && result.result === 'positive' &&
        Number.isFinite(date) && date <= asOfMs && date >= asOfMs - 30 * day) positive = true;
  }
  return positive;
}

function isConsentedAdult(person) {
  const { age, consent, researchConsent } = person;
  return Number.isSafeInteger(age) && categoriesFor(person, ageDimension)[0] !== unknown &&
    consent !== false && researchConsent !== false && (consent === true || researchConsent === true);
}

function contactable(person) {
  if (!Object.hasOwn(person, 'channels')) return person.contactable === true;
  return Array.isArray(person.channels) && person.channels.some(channel => ['email', 'sms', 'call'].includes(channel));
}

function addCount(record, key) {
  record[key] = (record[key] ?? 0) + 1;
}

await ensureDistinctPaths(inputPath ? [inputPath, outputPath] : [demoPath, outputPath]);
const { people, source, snapshotAt, tenant } = await loadSnapshot();
const asOfMs = Date.parse(snapshotAt);
const unique = uniqueParticipants(people, tenant);
const consented = [...unique.values()].filter(isConsentedAdult);
const groups = new Map(Object.keys(needs).map(code => [code, {
  healthNeed: { id: code, ...needs[code] },
  participantCount: 0,
  contactableCount: 0,
  ageBands: {},
  boroughs: {},
  reportedBarriers: Object.fromEntries([...barrierKeys, 'other'].map(key => [key, 0])),
  recentPositiveInfluenzaACount: 0,
}]));

for (const person of consented) {
  const group = groups.get(recentVisitNeed(person, asOfMs));
  group.participantCount++;
  addCount(group.ageBands, categoriesFor(person, ageDimension)[0]);
  const area = person.area ?? person.borough;
  addCount(group.boroughs, typeof area === 'string' ? (areaKeys.get(area.trim().toLowerCase()) ?? unknown) : unknown);
  if (contactable(person)) group.contactableCount++;
  if (hasRecentFinalPositiveFlu(person, asOfMs)) group.recentPositiveInfluenzaACount++;
  const barriers = person.barriers ?? person.reportedBarriers;
  const buckets = new Set();
  for (const value of Array.isArray(barriers) ? barriers : []) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const key = value.trim().toLowerCase();
    buckets.add(barrierKeys.has(key) ? key : 'other');
  }
  for (const key of buckets) addCount(group.reportedBarriers, key);
}

const denominator = consented.length;
const avatars = [...groups.entries()].map(([code, group]) => ({
  avatarId: 'rpp-need-' + code, label: group.healthNeed.label, ...group,
  populationShare: denominator ? group.participantCount / denominator : 0,
})).sort((a, b) => b.participantCount - a.participantCount || a.avatarId.localeCompare(b.avatarId));
avatars.forEach((avatar, index) => { avatar.populationRank = avatar.participantCount ? index + 1 : null; });

const output = {
  schemaVersion: 2,
  title: 'RPP health-need avatars',
  generatedAt: snapshotAt,
  synthetic: true,
  source,
  method: 'One broad avatar per recent coded visit-reason category (90-day window). Profiles include consented participants; borough, age band, reported barriers, contactability and recent positive influenza A are summaries, not grouping keys. Sorted by participant count.',
  interpretation: 'This is a descriptive synthetic RPP demo, not a forecast. Barrier counts can overlap because participants may report multiple barriers. Association or prediction claims require suitable outcome data and analysis.',
  summary: {
    inputRows: people.length, usableRows: people.length, distinctParticipants: unique.size,
    researchConsentedParticipants: denominator,
    contactableConsentedParticipants: avatars.reduce((total, avatar) => total + avatar.contactableCount, 0),
    avatars: avatars.length,
    mostRepresentedAvatarId: denominator ? avatars[0].avatarId : null,
  },
  avatars,
};

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2) + '\n');
}
if (!inputPath) {
  await writeJson(demoPath, { dataset: 'Wardlight synthetic NYC RPP demo', snapshotAt, synthetic: true, people });
}
await writeJson(outputPath, output);
process.stdout.write('Wrote ' + avatars.length + ' health-need avatars covering ' + denominator + ' research-consented participants.\n');
