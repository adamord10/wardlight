import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { apportion, benchmark, getPanelCatalog, makeSpec, previewPanel, seedPeople } from './index.mjs';
import { dimensions } from './catalog.mjs';

const scope = 'wardlight-demo';
const makePerson = (i, data = {}) => ({
  id: 'example-' + i, tenantId: scope, consent: true, channels: ['email'], age: 30, area: 'bronx', ...data,
});
const bounded = (field, bounds) => ({ field, mode: 'bounds', missing: 'include', constraint: 'hard', bounds });
const sample = seedPeople();

test('Census totals are reconstructible from the five original county rows', () => {
  const [first, ...rows] = readFileSync(new URL('./acs-2023-b01001-nyc.psv', import.meta.url), 'utf8').trim().split(/\r?\n/);
  const header = first.split('|');
  assert.equal(benchmark.total, 6776005);
  assert.equal(new Set(benchmark.cells.map(c=>c.countyFips)).size, 5);
  for (const row of rows) {
    const cols = row.split('|');
    const n = i => Number(cols[header.indexOf('B01001_E' + String(i).padStart(3,'0'))]);
    const children = [3,4,5,6,27,28,29,30].reduce((sum,i)=>sum+n(i),0);
    const cell = benchmark.cells.find(c => c.countyFips === cols[0].slice(-5));
    assert.equal(cell.adults, n(1) - children);
  }
  assert.ok(Math.abs(benchmark.cells.reduce((sum,c)=>sum+c.share,0) - 1) < 1e-10);
});

for (const { id, spec } of getPanelCatalog().presets) {
  test(id + ' preset is repeatable across input order, distinct and scoped', () => {
    const { summary, memberIds, reserveIds } = previewPanel(sample, spec);
    assert.equal(summary.status, 'feasible');
    assert.equal(memberIds.length, spec.size);
    assert.equal(new Set([...memberIds, ...reserveIds]).size, summary.counts.eligible);
    assert.ok(memberIds.every(id => sample.some(p => p.id === id && p.consent && p.channels.length)));
    const again = previewPanel([...sample].reverse(), spec);
    assert.deepEqual(again.memberIds, memberIds);
    assert.equal(again.summary.snapshotId, summary.snapshotId);
    assert.doesNotMatch(JSON.stringify(summary), /syn-\d+/);
  });
}

test('largest remainders respect the catalog tie-break on resize and explicit locks', () => {
  assert.deepEqual(apportion({a: 0.5, b: 0.3, c: 0.2}, 20), { a: 10,b: 6,c: 4 });
  assert.deepEqual(apportion({a: 0.5, b: 0.3, c: 0.2}, 25), { a: 13,b: 7,c: 5 });
  const spec = makeSpec('economic', { size: 21, balance: [{ field: 'income', mode: 'equal', missing: 'exclude', constraint: 'hard', bounds: { lower: { locked: 3 } } }] });
  assert.deepEqual(previewPanel(sample, spec).summary.cells.map(c=>c.selected), [3,9,9]);
});

test('frame separates consent, contact, and missing values', () => {
  const people = [
    makePerson(1,{ income: 'higher' }), makePerson(2,{ income: null }), makePerson(3,{ consent: false }),
    makePerson(4,{channels: []}), makePerson(5,{ tenantId: 'other' }), makePerson(6,{ age: 12 }),
  ];
  const spec = makeSpec('economic', { size: 1, balance: [{ field:'income',mode:'pool',constraint:'hard',missing:'exclude' }] });
  const {summary,memberIds} = previewPanel([...people, people[0]], spec);
  assert.deepEqual(memberIds, ['example-1']);
  assert.equal(summary.counts.population, 4);
  assert.equal(summary.counts.consented, 3);
  assert.equal(summary.counts.unreachable, 1);
  assert.equal(summary.counts.missingExcluded, 1);
  assert.equal(summary.counts.missing.income, 1);
  assert.notEqual(previewPanel(people.map(p=>({...p,consent:false})),spec).summary.snapshotId,summary.snapshotId);
  assert.equal(previewPanel(people, {...spec,requiresRecontact:false, balance:[]}).summary.counts.eligible,3);
});

test('latest authorized clinical evidence excludes superseded, future, home and entered-in-error tests', () => {
  const result = { id:'obs',code:'influenza-a',source:'chart',status:'final',result:'positive',revision:1,date:'2026-12-01',issued:'2026-12-02' };
  const clinical = [
    makePerson(1, {labResult:[result,{...result,revision:2,status:'corrected',result:'negative'}]}),
    makePerson(2, {labResult:[result,{...result,revision:2,status:'entered-in-error'}]}),
    makePerson(3, {labResult:[{...result,source:'patient-report'}]}),
    makePerson(4, {labResult:[{...result,date:'2025-10-01'}]}),
    makePerson(5, {labResult:[{...result,status:'preliminary'}]}),
    makePerson(6, {labResult:[result,{...result,revision:2,status:'corrected',result:'negative',issued:'2026-12-05'}]}),
    makePerson(7, {labResult:[result,{...result,id:'obs2'}]}),
  ];
  const draw = previewPanel(clinical,makeSpec('positive',{size:2}));
  assert.deepEqual(draw.memberIds.sort(),['example-6','example-7']);
});

test('city reference is rejected for a clinical subgroup or a different dimension', () => {
  const area = makeSpec('city').balance;
  assert.throws(()=>previewPanel(sample,makeSpec('visit',{balance:area})),/benchmark/);
  assert.throws(()=>previewPanel(sample,makeSpec('city',{ balance:[{...area[0],field:'income'}] })),/benchmark/);
});

test('hard joint bounds report a shortfall invisible in marginal availability', () => {
  const people = [
    ...[1,2,3].map(i => makePerson(i,{income:'higher'})),
    makePerson(4,{income:'lower'}),makePerson(5,{income:'higher',area:'queens'}),
  ];
  const spec = makeSpec('city',{size:4,balance:[bounded('area',{bronx:{min:4}}),bounded('income',{higher:{min:4}})]});
  const draw = previewPanel(people,spec);
  assert.equal(draw.summary.status,'infeasible');
  assert.deepEqual(draw.memberIds,[]);
  assert.match(draw.summary.issues.join(' '),/overlap for 3 people; at least 4/);
});

test('overlapping categories enforce bounds and numeric bins accept a catalog extension', () => {
  const catalog = [...dimensions, {id:'hours',label:'Hours per week',type:'number',filterable:true,balanceable:true,operators:['range'],categories:[
    {id:'short',label:'0–39',min:0,max:39},{id:'long',label:'40+',min:40,max:120},
  ]}];
  const people = [
    makePerson(1,{barriers:['food','pharmacy'],hours:24}),makePerson(2,{barriers:['food'],hours:50}),
    makePerson(3,{barriers:['pharmacy'],hours:50}),makePerson(4,{barriers:[],hours:30}),
  ];
  const spec = makeSpec('custom',{size:2,eligibility:{all:[{field:'hours',op:'range',min:10,max:80}]},balance:[
    bounded('barriers',{food:{min:2},pharmacy:{min:1}}),
    {field:'hours',mode:'equal',missing:'exclude',constraint:'hard'},
  ]});
  assert.deepEqual(previewPanel(people,spec,{catalog}).memberIds.sort(),['example-1','example-2']);
  assert.equal(previewPanel(people,spec,{catalog,nodeBudget:1}).summary.status,'timeout');
});

test('soft targets select the minimum absolute deviation without relaxing explicit bounds', () => {
  const people = [makePerson(1,{income:'lower'}),makePerson(2,{income:'lower'}),makePerson(3,{income:'middle'})];
  const spec = makeSpec('economic',{size:2,balance:[{field:'income',mode:'counts',counts:{higher:2},constraint:'soft',missing:'include',bounds:{middle:{min:1}}}]});
  const {summary,memberIds} = previewPanel(people,spec);
  assert.equal(summary.status,'feasible');
  assert.equal(summary.objective,4);
  assert.ok(memberIds.includes('example-3'));
});

test('invalid sizes, private fields, unrecognized categories and non-exhaustive shares are rejected', () => {
  assert.throws(()=>previewPanel(sample,makeSpec('city',{size:2.5})),/size/);
  assert.throws(()=>previewPanel(sample,makeSpec('custom',{eligibility:{any:[{field:'address',op:'known'}]}})),/unavailable/);
  const custom = {field:'area',mode:'custom',shares:{bronx:0.4},constraint:'hard',missing:'exclude'};
  assert.throws(()=>previewPanel(sample,makeSpec('custom',{balance:[custom]})),/100%/);
  assert.throws(()=>previewPanel(sample,makeSpec('custom',{balance:[{...custom,shares:{imaginary:1}}]})),/100%/);
  assert.equal(previewPanel([],makeSpec('visit')).summary.status,'infeasible');
});
