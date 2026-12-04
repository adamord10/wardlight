import { api, badge, btn, cardHead, empty, errorText, field, fmt, h, head, panel, pct, select, table, toast } from './ui.mjs';

const modes = {
  benchmark: 'Match NYC adult residents', pool: 'Proportional to eligible pool', equal: 'Equal shares',
  custom: 'Custom percentages', counts: 'Custom seat counts', bounds: 'Category limits only',
};
const operators = { eq: 'is', in: 'is any of', known: 'is known', unknown: 'is unknown', range: 'is within', event: 'has a qualifying event' };
const sourceLabels = { all: 'All patients', entered: 'Entered intakes', seeded: 'Seeded examples' };
const enteredTemplate = {
  id:'intake-frame', label:'All approved adult intakes',
  description:'Include submitted adult patients with research consent. Contact and borough can be unknown.',
};
const number = (value, update, options = {}) => h('input', {
  type: 'number', value: value ?? '', min: 0, step: 1, ...options,
  oninput: e => update(e.target.value === '' ? undefined : e.target.valueAsNumber),
});
const optionPairs = rows => rows.map(row => [row.id, row.label]);
const keyed = (values, labels) => values.map(value => [value, labels[value]]);
const details = (label, open, onToggle, ...children) => h('details', {
  open: open || null, ontoggle: event => onToggle(event.currentTarget.open),
}, h('summary', {}, label), ...children);

function firstClause(dimension, op = dimension.operators[0]) {
  const clause = { field: dimension.id, op };
  if (op === 'eq') clause.value = dimension.categories[0].id;
  if (op === 'in') clause.values = [dimension.categories[0].id];
  if (op === 'event') Object.assign(clause, { code: dimension.categories[0].id, days: 30 });
  if (op === 'range') Object.assign(clause, { min: dimension.categories[0]?.min ?? 0, max: dimension.categories.at(-1)?.max ?? 100 });
  return clause;
}

function setMode(rule, mode, dimension, size) {
  Object.assign(rule, { mode });
  delete rule.counts;
  delete rule.shares;
  if (mode === 'counts' || mode === 'custom') {
    const groups = dimension.categories;
    const total = mode === 'custom' ? 10000 : size;
    const floor = Math.floor(total / groups.length);
    const values = groups.map(({ id }, i) => {
      const n = floor + Number(i < total % groups.length);
      return [id, mode === 'custom' ? n / 10000 : n];
    });
    rule[mode === 'custom' ? 'shares' : 'counts'] = Object.fromEntries(values);
  }
  if (mode === 'bounds' && !Object.keys(rule.bounds ?? {}).length) rule.bounds = { [dimension.categories[0].id]: { min: 1 } };
  if (mode === 'benchmark') rule.missing = 'exclude';
}

export async function panelPage(ctx) {
  const [catalog, frozen] = await Promise.all([api('catalog'), api('panels')]);
  const container = h('div', {});
  const editor = h('div', { style: { minWidth: '0' } });
  const results = h('div', { 'aria-live': 'polite', style: { minWidth: '0' } });
  const frozenList = h('div', { style: { minWidth: '0' } });
  const filterDimensions = catalog.dimensions.filter(d => d.filterable);
  const balanceDimensions = catalog.dimensions.filter(d => d.balanceable);
  const dimensionFor = id => catalog.dimensions.find(d => d.id === id);
  let saved = frozen.panels;
  let spec = structuredClone(ctx.shared.panelDraft ?? catalog.presets[0].spec);
  const sourceId = () => spec.source ?? 'all';
  const cohortFor = source => catalog.cohorts.find(cohort => cohort.id === source);
  const inferTemplate = draft => draft.source === 'entered' && draft.presetId === 'custom' && Array.isArray(draft.eligibility.all) && draft.eligibility.all.length === 0 &&
    !draft.balance.length && !draft.requiresRecontact ? enteredTemplate.id : draft.presetId;
  let templateId = ctx.shared.panelTemplate ?? inferTemplate(spec);
  let name = ctx.shared.panelName ?? catalog.presets.find(p => p.id === spec.presetId)?.label ?? 'Panel';
  let preview = null;
  let frozenId = null;
  let revision = 0;
  let loading = false;
  let issue = '';
  let showFilters = false;
  let showTargets = false;
  let freezePending = false;
  const dirty = (redraw = false) => {
    revision++;
    preview = null;
    loading = false;
    issue = '';
    frozenId = null;
    ctx.shared.panelDraft = structuredClone(spec);
    ctx.shared.panelName = name;
    ctx.shared.panelTemplate = templateId;
    if (redraw) drawEditor();
    drawResults();
  };
  const change = (object, key, value, redraw = false) => { object[key] = value; dirty(redraw); };
  const setDraft = async (nextSpec, nextName, nextTemplate = inferTemplate(nextSpec)) => {
    spec = structuredClone(nextSpec);
    name = nextName;
    templateId = nextTemplate;
    showFilters = false;
    showTargets = false;
    dirty(true);
    await runPreview();
  };
  async function selectTemplate(source, id) {
    const isIntake = id === enteredTemplate.id;
    const preset = catalog.presets.find(p => p.id === (isIntake ? 'custom' : id));
    const next = structuredClone(preset.spec);
    next.source = source;
    if (source === 'entered') {
      next.size = Math.max(1, Math.min(isIntake ? 10 : next.size, cohortFor(source).eligible));
      next.requiresRecontact = false;
      next.balance = isIntake ? [] : next.balance.map(rule => rule.mode === 'benchmark' ?
        {...rule,mode:'pool',missing:'include'} : rule);
      if (isIntake) next.eligibility = {all:[]};
    }
    const label = isIntake ? 'Entered intake panel' : preset.label;
    await setDraft(next,label,id);
  }
  async function runPreview() {
    const request = ++revision;
    issue = ''; loading = true; preview = null; frozenId = null;
    drawResults();
    try {
      const fresh = await api('panels/preview', { spec });
      if (request === revision) preview = fresh;
    } catch (error) {
      if (request === revision) issue = errorText(error);
    } finally {
      if (request === revision) { loading = false; drawResults(); }
    }
  }
  async function freeze() {
    if (!preview || preview.status !== 'feasible' || freezePending) return;
    const request = revision;
    freezePending = true;
    try {
      const item = await api('panels/freeze', { previewId: preview.id, name });
      if (!saved.some(p => p.id === item.id)) saved.unshift(item);
      if (request === revision) frozenId = item.id;
      drawFrozen();
      toast('Panel frozen · ' + fmt(item.size) + ' people');
    } catch (error) {
      if (request === revision) { issue = errorText(error); preview = null; }
    } finally { freezePending = false; drawResults(); }
  }
  const openPoll = id => { ctx.shared.panelId = id; ctx.go('waves'); };
  const filterJoin = () => 'any' in spec.eligibility ? 'any' : 'all';
  const clauses = () => spec.eligibility[filterJoin()];
  const allowBench = () => sourceId() !== 'entered' && filterJoin() === 'all' && !clauses().length;
  function filtersEditor() {
    const parts = clauses().map((clause, i) => {
      const dimension = dimensionFor(clause.field);
      const replace = next => { clauses()[i] = next; dirty(true); };
      const categorySelect = (key, label) => field(label, select(optionPairs(dimension.categories), clause[key],
        e => change(clause, key, e.target.value)));
      let valueControl = null;
      if (clause.op === 'eq') valueControl = categorySelect('value', 'Value');
      if (clause.op === 'event') valueControl = h('div', { class: 'formrow' }, categorySelect('code', 'Event'),
        field('Lookback in days', number(clause.days, v => change(clause, 'days', v), { min: 1, max: 3650 })));
      if (clause.op === 'range') valueControl = h('div', { class: 'formrow' },
        field('From', number(clause.min, v => change(clause, 'min', v))), field('Through', number(clause.max, v => change(clause, 'max', v))));
      if (clause.op === 'in') valueControl = h('div', { class: 'row' }, dimension.categories.map(c =>
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: clause.values.includes(c.id), onchange: e =>
          change(clause, 'values', e.target.checked ? [...clause.values, c.id] : clause.values.filter(v => v !== c.id)) }), c.label)));
      return h('div', { class: 'item' }, h('div', { class: 'formrow' },
        field('Filter field', select(optionPairs(filterDimensions), clause.field,
          e => replace(firstClause(dimensionFor(e.target.value))))),
        field('Condition', select(keyed(dimension.operators, operators), clause.op,
          e => replace(firstClause(dimension, e.target.value))))),
      valueControl, btn('Remove filter', () => { clauses().splice(i, 1); dirty(true); }, 'quiet'));
    });
    return h('div', {}, field('Match conditions', select([['all', 'All conditions'], ['any', 'Any condition']], filterJoin(),
      e => { spec.eligibility = { [e.target.value]: clauses() }; dirty(true); })),
    parts, h('div', { class: 'actions' }, btn('Add filter', () => { clauses().push(firstClause(filterDimensions[0])); dirty(true); }, 'secondary','plus')));
  }
  function targetControls(rule, dim) {
    const groups = [...dim.categories];
    if (rule.missing === 'include') groups.push({ id: 'unknown', label: 'Unknown or declined' });
    const boundInput = (category, key) => {
      const current = rule.bounds?.[category.id]?.[key];
      return number(current, value => {
        rule.bounds ??= {};
        rule.bounds[category.id] ??= {};
        if (value === undefined) delete rule.bounds[category.id][key];
        else rule.bounds[category.id][key] = value;
        if (!Object.keys(rule.bounds[category.id]).length) delete rule.bounds[category.id];
        dirty();
      }, { 'aria-label': category.label + ' ' + key, placeholder: '—', class: 'control', style: { minWidth: '4.6rem', maxWidth: '6rem' } });
    };
    const editTarget = ['custom', 'counts'].includes(rule.mode);
    const headers = ['Category', ...(editTarget ? [rule.mode === 'custom' ? 'Target %' : 'Seats'] : []), 'Min', 'Max', 'Lock'];
    const rows = groups.map(c => {
      const isPercent = rule.mode === 'custom';
      const targets = (isPercent ? rule.shares : rule.counts) ?? {};
      const control = editTarget ? [number(isPercent ? Number(((targets[c.id] ?? 0) * 100).toFixed(6)) : targets[c.id] ?? 0, value => {
        if (value === undefined) delete targets[c.id];
        else targets[c.id] = isPercent ? value / 100 : value;
        dirty();
      }, { class: 'control', 'aria-label': c.label + (isPercent ? ' percentage' : ' target seats'), step: isPercent ? 'any' : 1, style: { minWidth: '5rem', maxWidth: '6rem' } })] : [];
      return [c.label, ...control, boundInput(c, 'min'), boundInput(c, 'max'), boundInput(c, 'locked')];
    });
    return h('div', {}, h('div', { class: 'formrow' },
      field('Target priority', select([['hard','Required'],['soft','Closest feasible']], rule.constraint, e => change(rule, 'constraint', e.target.value, true))),
      rule.constraint === 'soft' && field('Deviation weight', number(rule.weight ?? 1, v => change(rule, 'weight', v), { step: 'any', min: 0.01, max: 1000 })),
      field('Missing values', select(rule.mode === 'benchmark' ? [['exclude','Exclude and count']] : [['exclude','Exclude and count'],['include','Keep unknown group']], rule.missing,
        e => change(rule, 'missing', e.target.value, true)))),
    table(headers, rows));
  }
  function balanceEditor(rule, index) {
    const dim = dimensionFor(rule.field);
    const pickable = balanceDimensions.filter(d => !spec.balance.some((other, i) => i !== index && other.field === d.id));
    const availableModes = dim.type === 'multi' ? ['bounds'] : [
      ...(dim.id === 'area' && (allowBench() || rule.mode === 'benchmark') ? ['benchmark'] : []), 'pool', 'equal', 'custom', 'counts', 'bounds',
    ];
    return h('div', { class: 'item' },
      h('div', { class: 'formrow' },
        field('Balance field', select(optionPairs(pickable), dim.id, e => {
          const dimension = dimensionFor(e.target.value);
          const replacement = { field: dimension.id, mode: 'pool', constraint: 'hard', missing: 'exclude' };
          setMode(replacement, dimension.type === 'multi' ? 'bounds' : 'pool', dimension, spec.size);
          spec.balance[index] = replacement; dirty(true);
        })),
        field('Distribution', select(keyed(availableModes, modes), rule.mode, e => {
          setMode(rule, e.target.value, dim, spec.size); showTargets = true; dirty(true);
        }))),
      showTargets && targetControls(rule, dim),
      showTargets && btn('Remove distribution', () => { spec.balance.splice(index, 1); dirty(true); }, 'quiet'));
  }
  function drawEditor() {
    const templates = sourceId() === 'entered' ? [enteredTemplate,...catalog.presets] : catalog.presets;
    const preset = templates.find(p => p.id === templateId) ?? catalog.presets[0];
    const cohort = cohortFor(sourceId());
    const extra = balanceDimensions.find(d => !spec.balance.some(r => r.field === d.id));
    const targetOptions = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: showTargets, onchange: e => { showTargets = e.target.checked; drawEditor(); } }), 'Edit targets and limits');
    const sourceControl=select(catalog.cohorts.map(c=>[c.id,(sourceLabels[c.id] ?? c.label)+' ('+fmt(c.total)+')']),sourceId(),e=>{
      const nextSource=e.target.value;
      void selectTemplate(nextSource,nextSource === 'entered' ? enteredTemplate.id : 'city');
    });
    sourceControl.setAttribute('aria-label','Patient source');
    editor.replaceChildren(panel(cardHead('Configure the panel', 'Set who qualifies and how to distribute the available seats.'),
      field('Patient source',sourceControl),
      h('p',{class:'cohort-counts'},fmt(cohort.total)+' patients · '+fmt(cohort.consented)+' research consented · '+fmt(cohort.eligible)+' eligible adults · '+fmt(cohort.contactable)+' contactable'),
      field('Panel preset', select(optionPairs(templates), preset.id, e => { void selectTemplate(sourceId(),e.target.value); }),
        sourceId() === 'entered' && preset.id === 'city' ? 'Distribute seats by borough within the entered cohort.' : preset.description),
      h('div', { class: 'formrow' }, field('Panel size', number(spec.size, v => change(spec, 'size', v), { min: 1, max: 100000 })),
        field('Random seed', number(spec.seed, v => change(spec, 'seed', v), { max: 4294967295 }))),
      h('hr', { class: 'rule' }), h('h3', {}, 'Eligibility'), h('p', { class: 'help' }, sourceId() === 'entered' ?
        'Adult age and research permission must be recorded on the submitted intake.' : 'Adult hospital research participants · NYC demo frame'),
      h('label', { class: 'check', style: { margin: '.65rem 0' } }, h('input', { type: 'checkbox', checked: spec.requiresRecontact,
        onchange: e => change(spec, 'requiresRecontact', e.target.checked) }), 'Require a verified recontact channel'),
      details('Eligibility filters (' + clauses().length + ')', showFilters, value => { showFilters = value; }, filtersEditor()),
      h('hr', { class: 'rule' }), h('div', { class: 'section-actions' }, h('h3', {}, 'Seat distribution'), targetOptions),
      spec.balance.map(balanceEditor),
      extra && spec.balance.length < 4 && (showTargets || !spec.balance.length) && btn('Add distribution', () => {
        const rule = { field: extra.id, mode: 'pool', constraint: 'hard', missing: 'include' };
        if (extra.type === 'multi') setMode(rule, 'bounds', extra, spec.size);
        spec.balance.push(rule); showTargets = true; dirty(true);
      }, 'quiet', 'plus'),
      h('div', { class: 'actions' }, btn('Preview draw', runPreview, 'primary', 'panel'))));
  }
  function sourceView(data) {
    if (!data) return null;
    return h('div', { class: 'source' }, h('strong', {}, data.label), h('p', {}, data.period + ' · ' + fmt(data.total) + ' adult residents.'),
      h('p', {}, data.limitation), h('a', { href: data.definitionsUrl, target: '_blank', rel: 'noreferrer' }, 'Census table B01001'));
  }
  function cellsView(data) {
    return data.spec.balance.map(rule => {
      const dim = dimensionFor(rule.field);
      const cells = data.cells.filter(c => c.field === rule.field);
      const rows = cells.map(cell => [
        cell.label, fmt(cell.available), cell.target === null ? '—' : fmt(cell.target), data.status === 'feasible' ? fmt(cell.selected) : '—',
        cell.gap === null ? '—' : (cell.gap > 0 ? '+' : '') + cell.gap,
        cell.gapPoints === null ? '—' : (cell.gapPoints > 0 ? '+' : '') + cell.gapPoints.toFixed(1),
      ]);
      const comparison = rule.mode === 'benchmark' && data.benchmark && details('Compare borough shares', false, () => {},
        table(['Borough', 'Pool', 'ACS', 'Panel', 'Difference (pp)'], cells.map(cell => {
          const source = data.benchmark.cells.find(c => c.category === cell.category);
          const selectedShare = data.counts.selected ? cell.selected / data.counts.selected : null;
          const gapPoints = selectedShare === null ? null : 100 * (selectedShare - source.share);
          return [cell.label, pct(cell.available, data.counts.eligible), pct(source.adults, data.benchmark.total),
            selectedShare === null ? '—' : pct(cell.selected, data.counts.selected),
            gapPoints === null ? '—' : (gapPoints > 0 ? '+' : '') + gapPoints.toFixed(2)];
        })));
      return h('div', { class: 'item' }, h('h3', {}, dim.label), h('p', { class: 'help' }, modes[rule.mode]),
        table(['Category', 'Eligible', 'Target', 'Selected', 'Gap', 'Gap (pp)'], rows), comparison);
    });
  }
  function drawResults() {
    if (loading || issue || !preview) {
      results.replaceChildren(panel(cardHead('Draw preview'),
        empty(loading ? 'Checking availability…' : issue ? 'Review the draft' : 'Draft changed', issue || (loading ?
          'Checking eligibility, targets and joint limits.' : 'Run a preview to see eligible people and seat counts together.'))));
      return;
    }
    const counts = preview.counts;
    const feasible = preview.status === 'feasible';
    const stateLabel = feasible ? (frozenId ? 'Frozen' : 'Feasible') : preview.status === 'timeout' ? 'Search limit' : 'Shortfall';
    const countLine = (label, value) => h('div', { class: 'section-actions' }, h('span', {}, label), h('strong', {}, fmt(value)));
    const nameBox = h('input', { type: 'text', maxlength: 100, value: name, oninput: e => { name = e.target.value; ctx.shared.panelName = name; } });
    results.replaceChildren(panel(cardHead('Draw preview', (sourceLabels[preview.spec.source ?? 'all'] ?? 'Patient cohort') + ' · ' + preview.frameLabel, badge(stateLabel, feasible ? 'mint' : 'gold')),
      h('div', { class: 'section-actions' }, h('strong', { style: { fontSize: '2rem', letterSpacing: '-.05em' } }, fmt(counts.selected) + ' / ' + fmt(spec.size)),
        h('span', { class: 'help' }, 'seats filled')),
      details('Recruitment frame · ' + fmt(counts.eligible) + ' eligible', false, () => {},
        countLine('Adult population', counts.population), countLine('Research consent', counts.consented),
        countLine('Meet fixed filters', counts.filtered), countLine('Reachable', counts.contactable),
        countLine('Consented, unreachable', counts.unreachable), countLine('Excluded for missing values', counts.missingExcluded),
        countLine('Eligible for this draw', counts.eligible)),
      !feasible && h('div', { class: 'item', role: 'status' }, h('h3', {}, 'Constraint review'),
        h('ul', {}, preview.issues.map(text => h('li', {}, text)))),
      cellsView(preview), sourceView(preview.benchmark),
      feasible && h('div', { class: 'item' }, frozenId ?
        h('div', { class: 'receipt' }, h('strong', {}, 'Membership frozen'), h('p', {}, spec.requiresRecontact ? 'The saved draw is ready for a poll wave.' :
          'The saved draw includes all selected members. A poll wave can contact only members with an approved channel.'),
          btn('Open poll waves', () => openPoll(frozenId), 'quiet', 'waves')) :
        h('div', {}, field('Name this panel', nameBox),
          h('div', { class: 'actions' }, btn('Freeze panel', freeze, 'primary', 'lock')),
          h('p', { class: 'help' }, 'Freezing saves this membership. Outreach starts when a wave is released.')))));
  }
  function drawFrozen() {
    frozenList.replaceChildren(panel(cardHead('Frozen panels', 'Reopen a saved specification or use its fixed membership for a poll.'),
      saved.length ? saved.map(item => h('div', { class: 'item' },
        h('div', { class: 'section-actions' }, h('h3', {}, item.name), badge(fmt(item.size) + ' members','mint')),
        h('p', { class: 'help' }, (sourceLabels[item.summary.spec.source ?? 'all'] ?? 'Patient cohort') + ' · ' + new Date(item.createdAt).toLocaleString() + ' · Seed ' + item.summary.spec.seed),
        details('View frozen distribution',false,()=>{},cellsView(item.summary)),
        h('div', { class: 'actions' }, btn('Use as new draft', () => setDraft(item.summary.spec, item.name + ' · revision'), 'secondary'),
          btn('Open poll waves', () => openPoll(item.id), 'quiet','waves'),
          item.releasedWaves ? h('small', { class: 'help' }, 'Kept: a poll wave has been released.') :
            btn('Delete', async () => {
              if (!window.confirm('Delete the frozen panel "' + item.name + '"? Draft poll waves that use it are also removed.')) return;
              await api('panels/' + item.id + '/delete', {});
              saved = saved.filter(p => p.id !== item.id); drawFrozen(); toast('Frozen panel deleted');
            }, 'quiet')))) :
        empty('No frozen panels yet', 'Freeze a feasible preview to save your first panel.')));
  }
  drawEditor(); drawFrozen();
  container.append(head('Panel builder', 'Select a population, preview the draw, and freeze a reproducible panel.'),
    h('div', { class: 'stack', style: { gridTemplateColumns: 'minmax(0, 1fr)' } }, h('div', { class: 'columns equal' }, editor, results), frozenList));
  await runPreview();
  return container;
}
