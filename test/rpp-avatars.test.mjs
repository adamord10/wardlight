import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../scripts/build-rpp-avatars.mjs', import.meta.url));
const fixture = name => new URL('../fixtures/' + name, import.meta.url);
const snapshotAt = '2027-06-15T12:00:00Z';
const person = (id, fields = {}) => ({ id, tenantId: 'fictional-hospital', age: 40, consent: true, ...fields });
const snapshot = people => ({ synthetic: true, snapshotAt, people });
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'wardlight-rpp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, 'private-input-filename.json');
  const output = join(dir, 'avatars.json');
  const demo = join(dir, 'demo-people.json');
  function run(...flags) {
    const proc = spawnSync(process.execPath, [cli, '--output', output, '--demo-output', demo, ...flags], { encoding: 'utf8' });
    if (proc.error) throw proc.error;
    return proc;
  }
  async function importRows(value, ...flags) {
    await writeFile(input, JSON.stringify(value));
    return run('--input', input, ...flags);
  }
  return { input, output, demo, run, importRows };
}

function succeeds(proc) { assert.equal(proc.status, 0, proc.stderr); }
function fails(proc) { assert.notEqual(proc.status, 0, 'Expected the exporter to reject this input.'); }

test('default export reproduces the tracked fictional source and avatar counts', async t => {
  const w = await workspace(t);
  succeeds(w.run());
  const result = await readJson(w.output);
  assert.equal(result.synthetic, true);
  assert.equal(result.summary.inputRows, 1600);
  assert.equal(result.summary.researchConsentedParticipants, 1418);
  assert.equal(result.summary.contactableConsentedParticipants, 1246);
  assert.deepEqual(result.avatars.map(a => [a.healthNeed.id, a.participantCount]),
    [['headache',389], ['routine',383], ['cough',367], ['unknown',279]]);
  assert.deepEqual(result, await readJson(fixture('rpp-avatars.json')));
  assert.deepEqual(await readJson(w.demo), await readJson(fixture('rpp-demo-people.json')));
});

test('imports require a synthetic envelope, or explicit confirmation for bare arrays', async t => {
  const w = await workspace(t), rows = [person('p1')];
  fails(await w.importRows({ people: rows }));
  fails(await w.importRows({ synthetic: false, people: rows }, '--synthetic'));
  fails(await w.importRows({ synthetic: true }));
  fails(await w.importRows({ ...snapshot(rows), snapshotAt:'not a date' }));
  fails(await w.importRows(rows));
  succeeds(await w.importRows(rows, '--synthetic'));
  assert.equal((await readJson(w.output)).summary.researchConsentedParticipants, 1);
});

test('consent, contactability, age, and bucketed barrier counts use distinct eligible adults', async t => {
  const w = await workspace(t);
  const yes = person('active', { area: 'Queens', channels: [], contactable: true,
    barriers: ['housing', 'childcare', 'housing', 'food', 'food'] });
  const reordered = Object.fromEntries(Object.entries(yes).reverse());
  const rows = [yes, reordered,
    person('eligible-unknown-area', { area: 'private-address-value', channels: ['sms'] }),
    person('canonical-no', { consent: false, researchConsent: true }),
    person('alias-no', { consent: true, researchConsent: false }),
    ...[17, -10, 126, null].map((age, i) => person('age-' + i, { age }))];
  succeeds(await w.importRows(snapshot(rows)));
  const result = await readJson(w.output);
  assert.equal(result.summary.researchConsentedParticipants, 2);
  assert.equal(result.summary.contactableConsentedParticipants, 1);
  const group = result.avatars.find(a => a.healthNeed.id === 'unknown');
  assert.equal(group.participantCount, 2);
  assert.equal(group.contactableCount, 1);
  assert.equal(group.reportedBarriers.other, 1);
  assert.equal(group.reportedBarriers.food, 1);
  assert.equal(group.boroughs.queens, 1);
  assert.equal(group.boroughs.unknown, 1);
  assert.doesNotMatch(JSON.stringify(result), /private-address-value|private-input-filename|eligible-unknown-area/);
});

test('the input snapshot controls visit and lab windows, including later corrections', async t => {
  const w = await workspace(t);
  const visit = date => ({ code:'headache', date });
  const result = {id:'t1', code:'influenza-a', result:'positive', status:'final', source:'chart',
    date:'2027-06-05T12:00:00Z', issued:'2027-06-05T12:00:00Z', revision:1};
  const futureCorrection = {...result, result:'negative', status:'corrected', issued:'2027-06-16T12:00:00Z', revision:2};
  const priorCorrection = {...futureCorrection, issued:'2027-06-14T12:00:00Z'};
  succeeds(await w.importRows(snapshot([
    person('active', { visitReason:[visit(result.date)], labResult:[futureCorrection, result] }),
    person('corrected', {visitReason:[visit(result.date)], labResult:[result, priorCorrection]}),
    person('out-of-window', {visitReason:[visit('2027-01-01T12:00:00Z')],labResult:[]})
  ])));
  const { avatars } = await readJson(w.output);
  const recent = avatars.find(a => a.healthNeed.id === 'headache');
  assert.equal(recent.participantCount, 2);
  assert.equal(recent.recentPositiveInfluenzaACount, 1);
  assert.equal(avatars.find(a => a.healthNeed.id === 'unknown').participantCount, 1);
});

test('reject ambiguous identity and tenant scope; report no winner for an empty cohort', async t => {
  const w = await workspace(t);
  for (const id of [undefined, null, '', '   ', 1]) fails(await w.importRows(snapshot([person(id)])));
  fails(await w.importRows(snapshot([person('local'), person('foreign', {tenantId:'another-hospital'})])));
  fails(await w.importRows(snapshot([person('same'), person('same', {age:55})])));
  succeeds(await w.importRows(snapshot([person('off', {consent:false})])));
  const {summary} = await readJson(w.output);
  assert.equal(summary.researchConsentedParticipants, 0);
  assert.equal(summary.mostRepresentedAvatarId, null);
});

test('input/output path collisions preserve the source file', async t => {
  const w = await workspace(t);
  const original = JSON.stringify(snapshot([person('one')]));
  await writeFile(w.output, original);
  fails(w.run('--input', w.output));
  assert.equal(await readFile(w.output,'utf8'), original);
  const collidingOutputs = spawnSync(process.execPath, [cli, '--output', w.output, '--demo-output', w.output],
    {encoding:'utf8'});
  if (collidingOutputs.error) throw collidingOutputs.error;
  fails(collidingOutputs);
  assert.equal(await readFile(w.output,'utf8'), original);
});
