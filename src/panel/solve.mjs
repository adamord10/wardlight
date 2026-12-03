// Each group holds people with an identical membership vector across all constraint cells.
// Exploring group counts is equivalent to exploring binary person indicators for feasibility.
export function solveGroups(groups, cells, size, nodeBudget) {
  if (!cells.length) return { status: 'feasible', quantities: [size], objective: 0 };
  if (groups.every(group => group.indices.length === 1)) {
    const byCell = new Map(groups.map((group, i) => [group.indices[0], i]));
    const quantities = groups.map(() => 0);
    let used = 0;
    for (const [i, cell] of cells.entries()) {
      const groupIndex = byCell.get(i);
      if (groupIndex === undefined) {
        if (cell.min > 0) return { status: 'infeasible' };
        continue;
      }
      quantities[groupIndex] = cell.min;
      used += cell.min;
    }
    if (used > size) return { status: 'infeasible' };
    while (used < size) {
      let best = -1;
      let bestChange = Infinity;
      for (const [g, group] of groups.entries()) {
        const cell = cells[group.indices[0]];
        if (quantities[g] >= Math.min(group.people.length, cell.max)) continue;
        const change = cell.target === null ? 0 : (quantities[g] < cell.target ? -1 : 1) * cell.weight;
        if (change < bestChange) { best = g; bestChange = change; }
      }
      if (best < 0) return { status: 'infeasible' };
      quantities[best]++;
      used++;
    }
    const objective = cells.reduce((total, cell, i) => cell.target === null ? total :
      total + cell.weight * Math.abs((quantities[byCell.get(i)] ?? 0) - cell.target), 0);
    return { status: 'feasible', quantities, objective };
  }

  const suffix = Array.from({ length: groups.length + 1 }, () => new Int32Array(cells.length));
  const remaining = new Int32Array(groups.length + 1);
  for (let g = groups.length - 1; g >= 0; g--) {
    suffix[g].set(suffix[g + 1]);
    for (const i of groups[g].indices) suffix[g][i] += groups[g].people.length;
    remaining[g] = remaining[g + 1] + groups[g].people.length;
  }
  const selected = new Int32Array(cells.length);
  const quantities = new Int32Array(groups.length);
  let visited = 0;
  let best;
  let bestLoss = Infinity;
  let timeout = false;

  function explore(g, open) {
    if (bestLoss === 0 || timeout) return;
    if (++visited > nodeBudget) { timeout = true; return; }
    if (open < 0 || open > remaining[g]) return;
    let lowerBound = 0;
    for (const [i, cell] of cells.entries()) {
      const least = selected[i] + Math.max(0, open - (remaining[g] - suffix[g][i]));
      const most = selected[i] + Math.min(open, suffix[g][i]);
      if (least > cell.max || most < cell.min) return;
      if (cell.target !== null) lowerBound += cell.weight * Math.max(least - cell.target, cell.target - most, 0);
    }
    if (lowerBound >= bestLoss) return;
    if (g === groups.length) {
      bestLoss = lowerBound;
      best = [...quantities];
      return;
    }
    const group = groups[g];
    let min = Math.max(0, open - remaining[g + 1]);
    let max = Math.min(open, group.people.length);
    for (const i of group.indices) {
      min = Math.max(min, cells[i].min - selected[i] - suffix[g + 1][i]);
      max = Math.min(max, cells[i].max - selected[i]);
    }
    if (min > max) return;
    const pivot = Math.min(max, Math.max(min, Math.round(open * group.people.length / remaining[g])));
    const tryCount = amount => {
      quantities[g] = amount;
      for (const i of group.indices) selected[i] += amount;
      explore(g + 1, open - amount);
      for (const i of group.indices) selected[i] -= amount;
    };
    tryCount(pivot);
    for (let d = 1; !timeout && bestLoss !== 0 && (pivot - d >= min || pivot + d <= max); d++) {
      if (pivot + d <= max) tryCount(pivot + d);
      if (pivot - d >= min) tryCount(pivot - d);
    }
  }
  explore(0, size);
  if (timeout) return { status: 'timeout' };
  return best ? { status: 'feasible', quantities: best, objective: bestLoss } : { status: 'infeasible' };
}
