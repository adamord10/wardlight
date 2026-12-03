import { createHash } from 'node:crypto';
import { asOf, dimensions, tenantId as demoTenant } from './catalog.mjs';
import { benchmark } from './benchmark.mjs';
import { apportion, buildFilter, categoriesFor, dimensionFor, integer, requireValue, unknown } from './rules.mjs';
import { solveGroups } from './solve.mjs';

export { benchmark, apportion };
export { getPanelCatalog, makeSpec } from './catalog.mjs';
export { seedPeople } from './fixtures.mjs';

const algorithmVersion = 'group-count-bnb-1';
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

function describeRule(rule, catalog, spec) {
  requireValue(rule && typeof rule === 'object', 'Choose a balancing dimension.');
  const dimension = dimensionFor(catalog, rule.field, 'balanceable');
  requireValue(['benchmark', 'pool', 'equal', 'custom', 'counts', 'bounds'].includes(rule.mode), 'Choose a valid distribution.');
  requireValue(['hard', 'soft'].includes(rule.constraint), 'Choose hard or soft targets.');
  requireValue(['include', 'exclude'].includes(rule.missing), 'Choose a missing-value rule.');
  requireValue(dimension.type !== 'multi' || rule.mode === 'bounds', 'Overlapping categories require explicit bounds.');
  requireValue(rule.weight === undefined || (Number.isFinite(rule.weight) && rule.weight > 0 && rule.weight <= 1000), 'Use a positive target weight up to 1000.');
  if (rule.mode === 'benchmark') {
    requireValue(rule.field === 'area' && spec.eligibility.all?.length === 0 && rule.missing === 'exclude',
      'The NYC adult benchmark applies to the full adult frame by known borough. Choose the eligible pool or custom targets for a subgroup.');
  }
  return { rule, dimension };
}

function makeCells({ rule, dimension }, eligible, size) {
  const missingCount = eligible.filter(person => categoriesFor(person, dimension).includes(unknown)).length;
  const categories = [...dimension.categories];
  if (rule.missing === 'include' && (missingCount || rule.shares?.unknown !== undefined || rule.counts?.unknown !== undefined || rule.bounds?.unknown !== undefined)) {
    categories.push({ id: unknown, label: 'Unknown or declined' });
  }
  const available = Object.fromEntries(categories.map(c => [c.id, 0]));
  for (const person of eligible) for (const category of categoriesFor(person, dimension)) available[category]++;
  const validKeys = obj => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(key => Object.hasOwn(available, key));
  requireValue(!rule.bounds || validKeys(rule.bounds), 'Check the categories in the bounds.');
  const bounds = rule.bounds ?? {};
  const locked = {};
  for (const [category, bound] of Object.entries(bounds)) {
    requireValue(bound && typeof bound === 'object' && Object.keys(bound).every(k => ['min','max','locked'].includes(k) && integer(bound[k])), 'Bounds must contain whole nonnegative seat counts.');
    requireValue((bound.min ?? 0) <= (bound.max ?? Infinity), 'A minimum exceeds its maximum.');
    if (bound.locked !== undefined) {
      requireValue(bound.locked >= (bound.min ?? 0) && bound.locked <= (bound.max ?? Infinity), 'A locked count conflicts with its bounds.');
      locked[category] = bound.locked;
    }
  }
  let targets = {};
  if (rule.mode === 'counts') {
    requireValue(validKeys(rule.counts) && Object.values(rule.counts).every(integer) && Object.values(rule.counts).reduce((a,b)=>a+b,0) === size, 'Custom counts must sum to the requested size.');
    targets = Object.fromEntries(categories.map(c => [c.id, rule.counts[c.id] ?? 0]));
    requireValue(Object.entries(locked).every(([key, value]) => targets[key] === value), 'A locked count conflicts with a custom count.');
  } else if (rule.mode === 'bounds') {
    requireValue(Object.keys(bounds).length > 0, 'Set at least one explicit category bound.');
    targets = locked;
  } else {
    let weights;
    if (rule.mode === 'custom') {
      requireValue(validKeys(rule.shares) && Object.values(rule.shares).every(v => Number.isFinite(v) && v >= 0 && v <= 1)
        && Math.abs(Object.values(rule.shares).reduce((a,b)=>a+b,0) - 1) < 1e-8, 'Custom shares must total 100%.');
      weights = rule.shares;
    } else if (rule.mode === 'benchmark') weights = Object.fromEntries(benchmark.cells.map(c => [c.category,c.adults]));
    else if (rule.mode === 'equal') weights = Object.fromEntries(categories.map(c => [c.id, 1]));
    else weights = available;
    const seatsLeft = size - Object.values(locked).reduce((a,b)=>a+b,0);
    requireValue(seatsLeft >= 0, 'Locked counts exceed the requested panel size.');
    const unlocked = Object.fromEntries(categories.filter(c => !Object.hasOwn(locked, c.id)).map(c => [c.id, weights[c.id] ?? 0]));
    // An empty frame cannot supply a pool-proportional target. Leave it unresolved for the infeasibility report.
    const allocation = rule.mode === 'pool' && !eligible.length ? {} : apportion(unlocked, seatsLeft);
    targets = { ...locked, ...allocation };
  }
  return categories.map(({ id, label }) => {
    const bound = bounds[id] ?? {};
    const target = targets[id] ?? null;
    const hard = rule.constraint === 'hard' && target !== null;
    return {
      field: dimension.id, category: id, label, available: available[id], target,
      min: Math.max(bound.min ?? 0, bound.locked ?? 0, hard ? target : 0),
      max: Math.min(bound.max ?? size, bound.locked ?? size, hard ? target : size),
      weight: rule.weight ?? 1,
    };
  });
}

/** Server-only. The caller must enforce its role and supply the authenticated tenant. */
export function previewPanel(people, spec, { tenantId = demoTenant, catalog = dimensions, nodeBudget = 150000 } = {}) {
  requireValue(spec && spec.version === 1 && spec.frame === 'nyc-adult-hospital-opt-in' && spec.purpose === 'community_research', 'Unknown panel frame, purpose or version.');
  requireValue(spec.asOf === asOf, 'Choose the published fixture snapshot time.');
  requireValue(integer(spec.size) && spec.size > 0 && spec.size <= 100000, 'Use a panel size from 1 to 100,000.');
  requireValue(integer(spec.seed) && spec.seed <= 4294967295, 'Use a seed from 0 to 4,294,967,295.');
  requireValue(typeof spec.requiresRecontact === 'boolean', 'Choose whether this is a contactable panel.');
  requireValue(Array.isArray(spec.balance) && spec.balance.length <= 4 && new Set(spec.balance.map(r => r?.field)).size === spec.balance.length, 'Choose up to four distinct balancing dimensions.');
  const match = buildFilter(spec.eligibility, catalog, Date.parse(asOf));
  const rules = spec.balance.map(rule => describeRule(rule, catalog, spec));
  // Frames are materialized as one record per person. An inconsistent source must refresh its snapshot.
  const unique = new Map();
  for (const person of people) {
    if (person.tenantId !== tenantId || !integer(person.age) || person.age < 18) continue;
    requireValue(typeof person.id === 'string' && person.id.length && Array.isArray(person.channels), 'Invalid frame record.');
    if (unique.has(person.id)) {
      requireValue(digest(unique.get(person.id)) === digest(person), 'Conflicting records for one person. Refresh the frame.');
    } else unique.set(person.id, person);
  }
  const ordered = [...unique.values()].sort((a,b)=>compare(a.id, b.id));
  const consented = ordered.filter(p => p.consent === true);
  const matching = consented.filter(match);
  const reachable = p => p.channels.some(c => ['email', 'sms', 'call'].includes(c));
  const contactable = matching.filter(reachable);
  const permitted = spec.requiresRecontact ? contactable : matching;
  const missing = Object.fromEntries(rules.map(({ dimension }) => [
    dimension.id, permitted.filter(person => categoriesFor(person, dimension).includes(unknown)).length,
  ]));
  const eligible = permitted.filter(person => rules.every(({ rule, dimension }) =>
    rule.missing === 'include' || !categoriesFor(person, dimension).includes(unknown)));
  const counts = {
    population: ordered.length, consented: consented.length, filtered: matching.length,
    contactable: contactable.length, unreachable: matching.length - contactable.length,
    missingExcluded: permitted.length - eligible.length, missing, eligible: eligible.length, selected: 0,
  };
  const cells = rules.flatMap(rule => makeCells(rule, eligible, spec.size));
  const lookup = new Map(cells.map((cell, i) => [cell.field + ':' + cell.category, i]));
  const groupsBySignature = new Map();
  for (const p of eligible) {
    const indices = rules.flatMap(({ dimension }) => categoriesFor(p, dimension).map(c => lookup.get(dimension.id + ':' + c)));
    const signature = indices.join(',');
    if (!groupsBySignature.has(signature)) groupsBySignature.set(signature, { signature, indices, people: [] });
    groupsBySignature.get(signature).people.push({ id: p.id, rank: digest([algorithmVersion, spec.seed, p.id]) });
  }
  const groups = [...groupsBySignature.values()].sort((a,b) => compare(digest([spec.seed,a.signature]),digest([spec.seed,b.signature])));
  for (const group of groups) group.people.sort((a,b) => compare(a.rank,b.rank) || compare(a.id,b.id));
  const issues = [];
  if (spec.size > eligible.length) issues.push('Requested ' + spec.size + ' seats, but only ' + eligible.length + ' distinct people are eligible.');
  for (const cell of cells) {
    if (cell.min > cell.available) issues.push(cell.label + ' needs ' + cell.min + ' people; ' + cell.available + ' are available.');
    if (cell.min > cell.max) issues.push(cell.label + ' has a target conflicting with its locked counts or limits.');
  }
  for (let a = 0; a < cells.length; a++) {
    for (let b = a + 1; b < cells.length; b++) {
      const required = cells[a].min + cells[b].min - spec.size;
      if (required <= 0) continue;
      const intersection = groups.filter(g => g.indices.includes(a) && g.indices.includes(b)).reduce((sum,g)=>sum+g.people.length,0);
      if (intersection < required) issues.push(cells[a].label + ' and ' + cells[b].label + ' overlap for ' + intersection + ' people; at least ' + required + ' must overlap.');
    }
  }
  const solution = issues.length ? { status: 'infeasible' } : solveGroups(groups, cells, spec.size, nodeBudget);
  if (solution.status === 'timeout') issues.push('The solver reached its search limit. Narrow the number of balancing constraints and preview again.');
  if (solution.status === 'infeasible' && !issues.length) issues.push('The combined hard bounds cannot be met. Reduce the panel size, widen eligibility, or adjust the bounds.');
  const selected = cells.map(() => 0);
  const memberIds = [];
  const reserves = [];
  if (solution.status === 'feasible') {
    for (const [i, group] of groups.entries()) {
      const quantity = solution.quantities[i];
      for (const index of group.indices) selected[index] += quantity;
      memberIds.push(...group.people.slice(0, quantity).map(p => p.id));
      reserves.push(...group.people.slice(quantity));
    }
    counts.selected = memberIds.length;
  }
  const snapshotId = digest([tenantId, asOf, ordered]);
  const summary = {
    status: solution.status, snapshotId, algorithmVersion, spec: structuredClone(spec), counts, issues,
    objective: solution.objective ?? null, frameLabel: 'Synthetic NYC adult hospital opt-in pool',
    balanceLabel: 'Balanced on selected traits', benchmark: rules.some(({rule}) => rule.mode === 'benchmark') ? benchmark : null,
    cells: cells.map((cell,i) => ({
      ...cell, selected: selected[i],
      gap: solution.status === 'feasible' && cell.target !== null ? selected[i] - cell.target : null,
      gapPoints: solution.status === 'feasible' && cell.target !== null ? (selected[i] - cell.target) * 100 / spec.size : null,
    })),
  };
  return { summary, memberIds, reserveIds: reserves.sort((a,b)=>compare(a.rank,b.rank) || compare(a.id,b.id)).map(p=>p.id) };
}
