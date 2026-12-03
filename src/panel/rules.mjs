export function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

export const unknown = 'unknown';
export const integer = value => Number.isSafeInteger(value) && value >= 0;

export function dimensionFor(catalog, id, permission) {
  const definition = catalog.find(item => item.id === id && item[permission] === true);
  requireValue(definition, 'This field is unavailable for ' + (permission === 'filterable' ? 'filtering.' : 'balancing.'));
  return definition;
}

export function categoriesFor(person, dimension) {
  const value = person[dimension.id];
  if (dimension.type === 'number') {
    const bin = Number.isFinite(value) && dimension.categories.find(c => value >= c.min && value <= c.max);
    return [bin ? bin.id : unknown];
  }
  if (dimension.type === 'multi' && Array.isArray(value)) {
    if (value.length === 0) return [];
    const permitted = dimension.categories.filter(c => value.includes(c.id)).map(c => c.id);
    return permitted.length ? permitted : [unknown];
  }
  return [dimension.categories.some(c => c.id === value) ? value : unknown];
}

function eventMatches(person, clause, asOfMs) {
  const start = asOfMs - clause.days * 86400000;
  const inWindow = date => Date.parse(date) >= start && Date.parse(date) <= asOfMs;
  const events = person[clause.field] ?? [];
  if (clause.field === 'visitReason') return events.some(event => event.code === clause.code && inWindow(event.date));
  const latest = new Map();
  for (const result of events) {
    if (result.source !== 'chart' || !result.id || !(Date.parse(result.issued) <= asOfMs)) continue;
    const prior = latest.get(result.id);
    if (!prior || result.revision > prior.revision) latest.set(result.id, result);
  }
  return [...latest.values()].some(event => event.code === clause.code && ['final', 'corrected'].includes(event.status)
    && event.result === 'positive' && inWindow(event.date));
}

export function buildFilter(tree, catalog, asOfMs, depth = 0, budget = { nodes: 0 }) {
  requireValue(tree && typeof tree === 'object' && !Array.isArray(tree), 'Invalid filter.');
  requireValue(depth <= 5 && ++budget.nodes <= 48, 'Filter expression exceeds the supported size.');
  if ('all' in tree || 'any' in tree) {
    const op = 'all' in tree ? 'all' : 'any';
    requireValue(Object.keys(tree).length === 1 && Array.isArray(tree[op]), 'Choose one ALL or ANY group.');
    const filters = tree[op].map(item => buildFilter(item, catalog, asOfMs, depth + 1, budget));
    return person => op === 'all' ? filters.every(fn => fn(person)) : filters.some(fn => fn(person));
  }
  const dimension = dimensionFor(catalog, tree.field, 'filterable');
  requireValue(dimension.operators.includes(tree.op), 'Unsupported operator for ' + dimension.label + '.');
  const allowed = value => dimension.categories.some(c => c.id === value);
  switch (tree.op) {
    case 'eq':
      requireValue(allowed(tree.value), 'Choose a catalog category.');
      return person => categoriesFor(person, dimension).includes(tree.value);
    case 'in':
      requireValue(Array.isArray(tree.values) && tree.values.length > 0 && tree.values.every(allowed), 'Choose valid catalog categories.');
      return person => categoriesFor(person, dimension).some(value => tree.values.includes(value));
    case 'known': return person => !categoriesFor(person, dimension).includes(unknown);
    case 'unknown': return person => categoriesFor(person, dimension).includes(unknown);
    case 'range':
      requireValue(Number.isFinite(tree.min) && Number.isFinite(tree.max) && tree.min <= tree.max, 'Check the numeric range.');
      return person => Number.isFinite(person[dimension.id]) && person[dimension.id] >= tree.min && person[dimension.id] <= tree.max;
    case 'event':
      requireValue(allowed(tree.code) && integer(tree.days) && tree.days >= 1 && tree.days <= 3650, 'Choose a catalog code and a positive lookback of at most 3650 days.');
      return person => eventMatches(person, tree, asOfMs);
    default: throw new Error('Unsupported filter.');
  }
}

export function apportion(weights, size) {
  requireValue(integer(size) && Object.values(weights).every(v => Number.isFinite(v) && v >= 0), 'Invalid seat allocation.');
  const sum = Object.values(weights).reduce((a, b) => a + b, 0);
  requireValue(sum > 0 || size === 0, 'At least one unlocked category needs a positive weight.');
  const rows = Object.entries(weights).map(([id, weight], index) => {
    const exact = sum ? size * weight / sum : 0;
    const whole = Math.floor(exact);
    return { id, index, whole, remainder: Math.round((exact - whole) * 1e10) };
  });
  // Catalog order is the published tie-break. Quantization neutralizes floating-point tie noise.
  const ordered = [...rows].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const seatsLeft = size - rows.reduce((n, row) => n + row.whole, 0);
  for (let i = 0; i < seatsLeft; i++) ordered[i].whole++;
  return Object.fromEntries(rows.map(row => [row.id, row.whole]));
}
