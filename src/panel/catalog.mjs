import { benchmark } from './benchmark.mjs';

export const asOf = '2026-12-03T12:00:00Z';
export const tenantId = 'wardlight-demo';
const categories = entries => entries.map(([id, label]) => ({ id, label }));
const categorical = (id, label, entries) => ({
  id, label, type: 'category', categories: categories(entries),
  filterable: true, balanceable: true, operators: ['eq', 'in', 'known', 'unknown'],
});

export const dimensions = [
  categorical('area', 'Borough', benchmark.cells.map(cell => [cell.category, cell.label])),
  categorical('income', 'Self-reported household income', [
    ['lower', 'Under $50,000'], ['middle', '$50,000–$99,999'], ['higher', '$100,000 or more'],
  ]),
  categorical('student', 'Student status', [['yes', 'Student'], ['no', 'Non-student']]),
  categorical('shift', 'Work schedule', [['day', 'Daytime'], ['night', 'Night'], ['rotating', 'Rotating shifts']]),
  {
    id: 'age', label: 'Age', type: 'number', filterable: true, balanceable: true,
    operators: ['range', 'known', 'unknown'],
    categories: [
      { id: '18-34', label: '18–34', min: 18, max: 34 },
      { id: '35-64', label: '35–64', min: 35, max: 64 },
      { id: '65-plus', label: '65 and over', min: 65, max: 125 },
    ],
  },
  {
    ...categorical('barriers', 'Reported barriers', [['transport', 'Transport'], ['pharmacy', 'Pharmacy hours'], ['food', 'Food access']]),
    type: 'multi', operators: ['in', 'known', 'unknown'],
  },
  { id: 'visitReason', label: 'Reason for visit', type: 'event', filterable: true, balanceable: false, operators: ['event'], categories: categories([['headache', 'Headache'], ['cough', 'Cough'], ['routine', 'Routine visit']]) },
  { id: 'labResult', label: 'Positive chart test', type: 'event', filterable: true, balanceable: false, operators: ['event'], categories: categories([['influenza-a', 'Influenza A']]) },
];

const byArea = { field: 'area', mode: 'pool', constraint: 'hard', missing: 'include' };
const presets = [
  { id: 'city', label: 'Across the city', description: 'Balance a city hospital opt-in frame against the adult resident borough distribution.', size: 250, balance: [{ ...byArea, mode: 'benchmark', missing: 'exclude' }] },
  { id: 'economic', label: 'Economic demographics', description: 'Allocate seats equally across three self-reported household income bands.', size: 120, balance: [{ field: 'income', mode: 'equal', constraint: 'hard', missing: 'exclude' }] },
  { id: 'visit', label: 'Reason for visit', description: 'People seen for headaches in the preceding 90 days, balanced by borough.', size: 80, filters: [{ field: 'visitReason', op: 'event', code: 'headache', days: 90 }], balance: [byArea] },
  { id: 'positive', label: 'Positive test', description: 'People with a final or corrected positive influenza A chart result in the preceding 30 days.', size: 60, filters: [{ field: 'labResult', op: 'event', code: 'influenza-a', days: 30 }], balance: [byArea] },
  { id: 'custom', label: 'Custom panel', description: 'Students who report rotating shifts, distributed by borough.', size: 40, filters: [{ field: 'student', op: 'eq', value: 'yes' }, { field: 'shift', op: 'eq', value: 'rotating' }], balance: [byArea] },
];

export function makeSpec(id = 'city', overrides = {}) {
  const preset = presets.find(item => item.id === id);
  if (!preset) throw new Error('Unknown panel preset.');
  return structuredClone({
    version: 1, presetId: id, frame: 'nyc-adult-hospital-opt-in', purpose: 'community_research',
    size: preset.size, seed: 42, asOf, requiresRecontact: true,
    eligibility: { all: preset.filters ?? [] }, balance: preset.balance, ...overrides,
  });
}

export function getPanelCatalog() {
  return structuredClone({
    dimensions, asOf, benchmark,
    presets: presets.map(({ id, label, description }) => ({ id, label, description, spec: makeSpec(id) })),
  });
}
