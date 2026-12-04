import {api,badge,btn,cardHead,empty,errorText,field,fmt,h,head,icon,panel,select} from './ui.mjs';

const sources = {all:'All patients',entered:'Entered intakes',seeded:'Seeded examples'};
const sourceFor = row => ({entered:'Entered intake',seeded:'Seeded example'})[row.source] ?? 'Source unspecified';
const factSources = {chatgpt:'ChatGPT context',patient:'Patient entry',chart:'Synthetic chart',archive:'ChatGPT export',sample:'Seeded example'};
const pageSize = 12;
const hasValue = value => value !== undefined && value !== null && value !== '';
const words = text => String(text).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]+/g,' ').replace(/^./,s=>s.toUpperCase());
const plainLabel = item => typeof item === 'object' && item !== null ? item.label ?? item.value ?? item.id : item;
const chips = values => h('div',{class:'patient-chips'},values.map(value=>badge(plainLabel(value))));
const stamp = date => {
  if (!date || !Number.isFinite(Date.parse(date))) return '';
  return new Date(date).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
};

// Display all nested provenance and context fields without interpolating markup or flattening objects into strings.
function readable(value, definition) {
  if (!hasValue(value)) return h('span',{class:'muted'},'Not recorded');
  if (Array.isArray(value)) {
    return value.length ? h('ul',{class:'patient-values'},value.map(item=>h('li',{},readable(item,definition)))) :
      h('span',{class:'muted'},'None recorded');
  }
  if (typeof value === 'object') {
    return h('dl',{class:'patient-kv'},Object.entries(value).map(([key,item])=>h('div',{},h('dt',{},words(key)),h('dd',{},readable(item)))));
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const match = definition?.options?.find?.(option => typeof option === 'object' && option && (option.id ?? option.value) === value);
  return match?.label ?? String(value);
}

function contextRow(label,value) {
  if (!hasValue(value) || (typeof value === 'object' && !Object.keys(value).length)) return null;
  return h('div',{class:'patient-context'},h('strong',{},label),h('div',{},readable(value)));
}

function factView(fact,definition) {
  const title = definition?.label ?? fact.label ?? words(fact.field ?? fact.kind ?? 'Recorded finding');
  const value = Object.hasOwn(fact,'value') ? fact.value : fact.text;
  const extra = Object.fromEntries(Object.entries(fact).filter(([key]) =>
    !['id','field','kind','label','value','text','context','source'].includes(key)));
  return h('article',{class:'patient-fact'},h('h4',{},title),h('div',{class:'patient-value'},readable(value,definition)),
    contextRow('Context',fact.context),contextRow('Source',typeof fact.source === 'string' ? (factSources[fact.source] ?? fact.source) : fact.source),
    contextRow('Record details',extra));
}

function summaryGroup(group,catalog,facts,chartFields) {
  const byField = new Map(catalog.map(item=>[item.id,item]));
  const present = new Set(facts.map(fact=>fact.field));
  const chartOnly = catalog.filter(item=>!present.has(item.id) && chartFields.has(item.id));
  const blanks = catalog.filter(item=>!present.has(item.id) && !chartFields.has(item.id));
  return h('section',{class:'patient-group'},h('div',{class:'section-actions'},h('h3',{},words(group)),
    h('small',{},fmt(present.size+chartOnly.length)+' recorded · '+fmt(blanks.length)+' unrecorded')),
    facts.map(fact=>factView(fact,byField.get(fact.field))),
    chartOnly.length > 0 && h('p',{class:'help'},'Chart evidence below covers '+chartOnly.map(item=>item.label).join(', ')+'.'),
    blanks.length > 0 && h('details',{class:'patient-unknowns'},
      h('summary',{},'Unrecorded fields ('+blanks.length+')'),h('ul',{},blanks.map(item=>h('li',{},item.label)))));
}

function profilePage(person,summary,onBack) {
  const catalog = person.catalog ?? [];
  const definitions = new Map(catalog.map(item=>[item.id,item]));
  const facts = person.facts ?? [];
  const grouped = new Map();
  function groupFor(name) {
    if (!grouped.has(name)) grouped.set(name,{catalog:[],facts:[]});
    return grouped.get(name);
  }
  for (const item of catalog) groupFor(item.group || 'Other details').catalog.push(item);
  for (const fact of facts) groupFor(definitions.get(fact.field)?.group || 'Other details').facts.push(fact);
  // Sections with information precede the entirely unrecorded sections.
  const sections = [...grouped].sort((a,b)=>Number(Boolean(b[1].facts.length))-Number(Boolean(a[1].facts.length)));
  const issues = person.issues ?? summary.issues ?? [];
  const tags = person.tags ?? summary.tags ?? [];
  const chart = person.chartFacts ?? [];
  const chartFields = new Set(chart.map(fact=>fact.field));
  const conflicts = person.conflicts ?? [];
  const grants = person.grants ?? {};
  const updated = stamp(person.updatedAt);
  const label = person.label || summary.label || person.id;
  const source = sourceFor(person);
  const availability = [];
  if (typeof grants.care === 'boolean') availability.push(grants.care ? 'Visit care approved' : 'Visit care withheld');
  if (typeof grants.research === 'boolean') availability.push(grants.research ? 'Research approved' : 'Research withheld');
  if (['email','sms','call'].includes(person.contact)) availability.push('Recontact · '+({email:'Email',sms:'SMS',call:'Phone call'})[person.contact]);
  return h('div',{class:'stack'},
    panel(
      h('div',{class:'section-actions'},btn('Back to patient list',onBack,'quiet directory-back'),badge(source,person.source==='entered'?'mint':'blue')),
      h('h2',{class:'patient-profile-title',tabindex:-1},label),
      h('p',{class:'help patient-profile-id'},person.id,updated && ' · Updated '+updated),
      availability.length>0 && h('div',{class:'patient-chips'},availability.map(item=>badge(item))),
      tags.length>0 && h('div',{class:'patient-section'},h('h3',{},'Tags'),chips(tags)),
      h('div',{class:'patient-section'},h('h3',{},'Community concerns'),
        issues.length ? h('ul',{class:'patient-values'},issues.map(issue=>h('li',{},readable(issue,definitions.get('barriers'))))) :
          h('p',{class:'help'},'No community concerns recorded.'))),
    panel(cardHead('Intake and profile fields','Recorded values include their available source and context.'),
      sections.length ? sections.map(([group,data])=>summaryGroup(group,data.catalog,data.facts,chartFields)) :
        h('p',{class:'help'},'No profile fields are available.')),
    panel(cardHead('Chart evidence','Chart records carry their own source and effective date.'),
      chart.length ? chart.map(fact=>factView(fact,definitions.get(fact.field))) : h('p',{class:'help'},'No chart evidence is available.'),
      conflicts.length>0 && h('div',{class:'patient-section'},h('h3',{},'Sources to reconcile'),conflicts.map(item=>h('div',{class:'patient-fact'},readable(item))))));
}

export async function patientsPage(ctx) {
  const sessionState = ctx.shared.patientDirectory ??= {source:'all',q:'',offset:0};
  const root = h('div',{class:'directory-page'});
  const master = h('div',{class:'directory-list card'});
  const list = h('div',{class:'directory-results'});
  const resultsHeading = h('p',{class:'help','aria-live':'polite'});
  const pagination = h('div',{class:'directory-pages'});
  const detail = h('div',{class:'directory-detail','aria-label':'Patient details'});
  const layout = h('div',{class:'directory-layout'},master,detail);
  const countsView = h('div',{class:'directory-counts'});
  let listEpoch=0, detailEpoch=0, selected=null, current=null;
  let searchTimer;
  const search = h('input',{type:'search',value:sessionState.q,placeholder:'Search patients',maxlength:120,autocomplete:'off',
    oninput:()=>{
      sessionState.q=search.value.trim();
      sessionState.offset=0;
      listEpoch++; detailEpoch++;
      clearTimeout(searchTimer);
      searchTimer=setTimeout(()=>{ void loadList(); },220);
    }});
  const source = select(Object.entries(sources),sessionState.source,e=>{
    sessionState.source=e.target.value;sessionState.offset=0;clearTimeout(searchTimer);
    void loadList();
  });
  source.setAttribute('aria-label','Patient source');
  const controls = h('form',{class:'directory-controls',onsubmit:event=>{
    event.preventDefault();clearTimeout(searchTimer);sessionState.q=search.value.trim();sessionState.offset=0;void loadList();
  }},field('Search by patient, ID or tag',search),field('Patient source',source));
  master.append(h('h2',{},'Patient list'),controls,resultsHeading,list,pagination);
  root.append(head('Patient directory','Browse submitted intakes and seeded examples. Open a patient to inspect their profile, community concerns and chart evidence.'),
    countsView,layout);

  function backToList() {
    layout.classList.remove('show-detail');
    const active = [...list.querySelectorAll('button')].find(button=>button.getAttribute('aria-pressed') === 'true');
    (active ?? search).focus();
  }
  function renderRows() {
    list.replaceChildren(...current.patients.map(patient=>{
      const isSelected=selected===patient.id;
      const info=[
        hasValue(patient.age) ? 'Age '+patient.age : null,
        hasValue(patient.area) ? words(patient.area) : null,
        hasValue(patient.visitReason) ? plainLabel(patient.visitReason) : null,
      ].filter(Boolean);
      return h('button',{type:'button',class:'directory-patient'+(isSelected?' selected':''),'aria-pressed':String(isSelected),
        'aria-label':'Open '+(patient.label ?? patient.id),onclick:()=>{ void openPatient(patient,true); }},
        h('span',{class:'directory-avatar', 'aria-hidden':'true'},icon('group',17)),
        h('span',{class:'directory-row-copy'},h('strong',{},patient.label ?? patient.id),h('small',{},sourceFor(patient)),
          info.length>0 && h('small',{},info.join(' · '))));
    }));
  }
  async function openPatient(patient,focus=false) {
    const turn=++detailEpoch;
    selected=patient.id;renderRows();
    if(focus) layout.classList.add('show-detail');
    detail.replaceChildren(h('p',{class:'card help',role:'status'},'Loading patient details…'));
    try {
      const person=await api('patients/'+encodeURIComponent(patient.id));
      if(turn!==detailEpoch) return;
      detail.replaceChildren(profilePage(person,patient,backToList));
      if(focus) detail.querySelector('.patient-profile-title').focus({preventScroll:true});
    } catch(error) {
      if(turn===detailEpoch) detail.replaceChildren(panel(empty('Patient details unavailable',errorText(error)),
        btn('Back to patient list',backToList,'quiet'),btn('Retry',()=>openPatient(patient,focus))));
    }
  }
  async function loadList() {
    const turn=++listEpoch;detailEpoch++;layout.classList.remove('show-detail');
    resultsHeading.textContent='Loading patients…';
    list.replaceChildren();pagination.replaceChildren();detail.replaceChildren();
    const query = new URLSearchParams({source:sessionState.source,q:sessionState.q,offset:String(sessionState.offset),limit:String(pageSize)});
    try {
      const next=await api('patients?'+query);
      if(turn!==listEpoch) return;
      if(next.total>0 && !next.patients.length && sessionState.offset>0) {
        sessionState.offset=Math.floor((next.total-1)/pageSize)*pageSize;return loadList();
      }
      current=next;
      countsView.replaceChildren(...['entered','seeded','all'].map(key=>h('div',{},h('span',{},sources[key]),h('strong',{},fmt(next.counts[key])))));
      const count=next.patients.length;
      resultsHeading.textContent=next.total===1 ? '1 patient' : count ? fmt(next.offset+1)+'–'+fmt(next.offset+count)+' of '+fmt(next.total)+' patients' : '0 patients';
      if(!count){
        selected=null;
        list.replaceChildren(empty(sessionState.source==='entered' && !next.counts.entered ? 'No entered intakes yet' : 'No matching patients',
          sessionState.source==='entered' && !next.counts.entered ? 'Submitted intakes shared for visit care appear here.' : 'Try a different search or patient source.'));
        return;
      }
      const prev=btn('Previous',()=>{sessionState.offset=Math.max(0,next.offset-pageSize);return loadList();});
      const after=btn('Next',()=>{sessionState.offset=next.offset+pageSize;return loadList();});
      prev.disabled=next.offset===0;after.disabled=next.offset+count>=next.total;
      pagination.replaceChildren(prev,h('small',{},'Page '+fmt(Math.floor(next.offset/pageSize)+1)+' of '+fmt(Math.ceil(next.total/pageSize))),after);
      const chosen=next.patients.find(person=>person.id===selected) ?? next.patients[0];
      await openPatient(chosen);
    } catch(error) {
      if(turn!==listEpoch) return;
      resultsHeading.textContent='';
      list.replaceChildren(empty('Patient list unavailable',errorText(error)),btn('Retry',loadList));
    }
  }
  await loadList();
  return root;
}
