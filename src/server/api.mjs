import { createHash, randomInt } from 'node:crypto';
import { applyReview, buildBrief, demoScope } from '../intake/index.mjs';
import { getPanelCatalog, makeSpec, previewPanel, seedPeople } from '../panel/index.mjs';
import { demand, digest, Fault, id, roles } from './core.mjs';
import { getSignals } from './community.mjs';
import { cleanText, dispatchWave, newWave, neutralInvitation, recordAnswer, releaseWave, simulateWave, surveyView, waveView, withdraw } from './waves.mjs';
import { directory, effectiveGrants, enteredDetail, enteredFrame, entries, patientKey, patientSlot, patientSources, registerPair, saveProfile, seededDetail, visitScope } from './profiles.mjs';

const people = seedPeople(1600, demoScope.tenantId);
const catalog = getPanelCatalog();
const boroughs = new Map(catalog.dimensions.find(dim => dim.id === 'area').categories.map(cell => [cell.id, cell.label]));
const instant = () => new Date().toISOString();
const envRoles = (session) => session.roles ?? (session.facilitator ? roles : [session.role]);
const inRole = (session, ...required) => demand(required.includes(session.role), 403, 'This operation requires the appropriate workspace role.');
const paired = (session) => demand(session.paired, 403, 'Pair this device to the visit first.');
const sessionView = (session,state) => ({ role: session.role, roles: envRoles(session), paired: Boolean(session.paired),
  scope: session.role === 'patient' && session.paired ? visitScope(state,patientKey(session)) : null,
  owner: Boolean(session.owner ?? session.facilitator), mode: 'synthetic' });
const findItem = (items, key, message = 'This item is unavailable in this workspace.') => {
  const item = items.find(entry => entry.id === key);
  demand(item, 404, message);
  return item;
};
const panelView = ({ id, name, size, createdAt, summary }) => ({ id, name, size, createdAt, summary });
const visitView = (state,scope) => ({ scope, version: state.record?.version ?? 0, findings: state.record?.findings ?? [],
  followup: state.followup, contact: state.contact, grants: state.record?.grants ?? {care:false,research:false},
  researchProfile: state.researchProfile ?? null, paired: true });
const audit = (state, kind, session, target) => state.audit.push({ at: instant(), action: kind, role: session?.role ?? 'survey', target });
function validSource(value) {
  demand(patientSources.includes(value),422,'Choose entered, seeded or all profiles.');return value;
}
function researchPool(state,source='all') {
  validSource(source);
  const seeded=source==='entered'?[]:people.map(person => state.withdrawn.includes(person.id) ? { ...person, consent:false, channels:[] } : person);
  const entered=source==='seeded'?[]:entries(state).map(([key,slot])=>enteredFrame(state,key,slot));
  return [...seeded,...entered];
}
const adult=person=>Number.isInteger(person.age)&&person.age>=18&&person.age<=125;
const frame=(state,source)=>researchPool(state,source).filter(adult);
function cohorts(state) {
  return patientSources.map(id=>{
    const pool=researchPool(state,id),consented=pool.filter(p=>p.consent),eligible=consented.filter(adult);
    return {id,label:{all:'All profiles',entered:'Entered patients',seeded:'Seeded sample patients'}[id],total:pool.length,
      consented:consented.length,eligible:eligible.length,contactable:eligible.filter(p=>p.channels.length).length};
  });
}
function cancelUnavailableIntakeInvitations(state,key,slot) {
  for (const wave of state.waves) {
    for (const invitation of wave.invitations) {
      if (invitation.personId === key && (!effectiveGrants(slot).research || invitation.channel !== slot.contact)) {
        invitation.status = 'opted_out';
      }
    }
  }
}

function computePreview(state, spec) {
  let result;
  const source=validSource(spec.source??'all');
  demand(source!=='entered'||!spec.balance?.some(rule=>rule?.mode==='benchmark'),422,'Use the approved entered pool or custom targets for this cohort.');
  try { result = previewPanel(frame(state,source), {...spec,source}, { tenantId: demoScope.tenantId }); }
  catch (error) { throw new Fault(422, error.message || 'Invalid panel specification.'); }
  result.summary.frameLabel={all:'All synthetic adult profiles',seeded:'Seeded adult sample',entered:'Entered adult patient profiles'}[source];
  return { id: id(), ...result };
}

function safeSpec(body) {
  if (body.spec) {
    demand(typeof body.spec === 'object' && !Array.isArray(body.spec), 422, 'Invalid panel specification.');
    return body.spec;
  }
  const { preset = 'city', size, seed, balance, eligibility,source,requiresRecontact } = body;
  const defaults=source==='entered'?{size:1,requiresRecontact:false,balance:[]}:{};
  try { return makeSpec(preset, {...defaults,...Object.fromEntries(Object.entries({ size, seed, balance, eligibility,source,requiresRecontact }).filter(([,v]) => v !== undefined))}); }
  catch { throw new Fault(422, 'Choose a recognized panel preset.'); }
}

function summaryWithLabels(wave, outreach = false) {
  const view = waveView(wave, outreach);
  view.groups = view.groups.map(cell => ({ ...cell, label: boroughs.get(cell.label) ?? cell.label }));
  return view;
}

async function scopedSurvey(store, link, method, body, session) {
  const state = await store.get(link.workspace);
  const wave = state.waves.find(item => item.invitations.some(inv => inv.id === link.record_id));
  demand(wave, 404, 'Survey not found.');
  const invitation = findItem(wave.invitations, link.record_id);
  demand(Date.parse(wave.opensAt) <= Date.now() && Date.parse(wave.closesAt) > Date.now(), 410, 'This survey is closed.');
  if (method === 'POST') {
    if (body.action === 'withdraw') withdraw(state, invitation.personId);
    else if (body.action === 'decline') {
      demand(!invitation.activeAnswer && invitation.status !== 'opted_out', 409, 'This invitation already has a disposition.');
      invitation.status = 'declined';
    } else {
      if (body.questionVersion !== undefined) demand(body.questionVersion === wave.questionVersion, 409, 'Refresh this questionnaire before submitting.');
      let source = 'participant';
      if (invitation.channel === 'call') {
        demand(session?.workspace === link.workspace && session?.role === 'outreach', 403, 'Only an outreach coordinator can record this call.');
        source = 'recorded_call';
      }
      recordAnswer(wave, invitation, body.answer, source);
    }
    audit(state, 'survey.disposition', null, invitation.id);
    await store.save(link.workspace, state);
  }
  return surveyView(wave, invitation);
}

export async function route(store, method, pathname, query, body, token, setSessionCookie) {
  let session = await store.session(token);
  if (method === 'GET' && pathname === '/api/health') return { status: 'ok', mode: 'synthetic' };
  if (method === 'GET' && pathname === '/api/session') {
    if (!session) { const fresh = await store.start(); setSessionCookie(fresh); session = await store.session(fresh); }
    return sessionView(session,session.role==='patient'&&session.paired?await store.get(session.workspace):null);
  }
  if (method === 'POST' && pathname === '/api/pair') {
    const link = await store.resolve('visit', body.token, true);
    demand(typeof body.verificationCode === 'string' && /^[0-9]{6}$/.test(body.verificationCode) &&
      link.record_id === demoScope.encounterId + '/' + digest(body.verificationCode), 403, 'Check the visit verification code.');
    demand(!session || session.facilitator || session.role === 'patient', 403, 'Use a separate patient account to pair this visit.');
    const fresh = await store.pair(session, link.workspace);
    if (fresh) setSessionCookie(fresh);
    const patient=await store.session(fresh??token),key=patientKey(patient),state=await store.get(link.workspace);
    registerPair(state,key); await store.save(link.workspace,state);
    return visitView(patientSlot(state,key),visitScope(state,key));
  }
  if (method === 'POST' && ['/api/team/join','/api/team/accept'].includes(pathname)) {
    const link = await store.resolve('team', body.token, true);
    demand(['planner','clinician','outreach'].includes(link.record_id), 403, 'This team role is unavailable.');
    const joined = await store.join(session, link.workspace, link.record_id);
    setSessionCookie(joined);
    return sessionView(await store.session(joined));
  }
  const survey = pathname.match(/^\/api\/survey\/([A-Za-z0-9_-]+)$/);
  if (survey) return scopedSurvey(store, await store.resolve('survey', survey[1]), method, body, session);
  demand(session, 401, 'Open a demo session before continuing.');
  if (pathname === '/api/team/invites' && method === 'POST') {
    demand(session.owner ?? session.facilitator, 403, 'Only the workspace owner can invite staff.');
    demand(['planner','clinician','outreach'].includes(body.role), 422, 'Choose a planner, clinician or outreach role.');
    const expires = Date.now() + 15 * 60_000;
    const invite = store.issue(session.workspace, 'team', body.role, expires);
    return {token:invite, url:'/?join=' + invite, role:body.role, expiresAt:new Date(expires).toISOString()};
  }
  if (method === 'POST' && pathname === '/api/role') {
    demand(envRoles(session).includes(body.role), 403, 'Your account is not assigned to that role.');
    await store.setRole(session, body.role);
    return sessionView({ ...session, role: body.role },body.role==='patient'&&session.paired?await store.get(session.workspace):null);
  }
  const state = await store.get(session.workspace);
  const persist = async (value) => { await store.save(session.workspace, state); return value; };
  if (method === 'POST' && pathname === '/api/visits') {
    demand(session.facilitator || session.role === 'clinician', 403, 'Only the workspace owner or assigned clinician can issue visit requests.');
    const expires = Date.now() + 15 * 60_000;
    const code = String(randomInt(100_000, 1_000_000));
    const token = store.issue(session.workspace, 'visit', demoScope.encounterId + '/' + digest(code), expires);
    audit(state, 'visit.requested', session, demoScope.encounterId);
    return persist({ token, url: '/?pair=' + token, verificationCode: code, expiresAt: new Date(expires).toISOString() });
  }
  if (pathname === '/api/visit' && method === 'GET') {
    inRole(session, 'patient'); paired(session);
    const key=patientKey(session);
    return visitView(patientSlot(state,key),visitScope(state,key));
  }
  if(pathname==='/api/profile' && ['POST','GET'].includes(method)){
    inRole(session,'patient'); paired(session);
    const key=patientKey(session);
    if(method==='GET')return enteredDetail(state,key);
    const profile=saveProfile(state,key,body);
    cancelUnavailableIntakeInvitations(state,key,patientSlot(state,key));
    audit(state,'profile.saved',session,key);return persist(profile);
  }
  if(pathname==='/api/patients'&&method==='GET'){
    inRole(session,'clinician','admin');return directory(state,people,validSource(query.get('source')??'all'),query);
  }
  const detailPath=pathname.match(/^\/api\/patients\/([a-zA-Z0-9-]+)$/);
  if(detailPath&&method==='GET'){
    inRole(session,'clinician','admin');const key=detailPath[1];
    const sample=people.find(p=>p.id===key);if(sample)return seededDetail(sample);
    const found=entries(state).find(([id,slot])=>key===id&&effectiveGrants(slot).care);
    demand(found,404,'This profile is unavailable.');return enteredDetail(state,key,found[1]);
  }
  if (pathname === '/api/review' && method === 'POST') {
    inRole(session, 'patient'); paired(session);
    const key=patientKey(session),slot=patientSlot(state,key,true),scope=visitScope(state,key);
    const { followup, contact, researchProfile, ...submission } = body;
    const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    demand(typeof submission.idempotencyKey === 'string' && submission.idempotencyKey.length >= 1 &&
      submission.idempotencyKey.length <= 150, 422, 'Include a valid submission key.');
    const known = Object.hasOwn(slot.processed, submission.idempotencyKey) && slot.processed[submission.idempotencyKey];
    if (known) {
      demand(known === hash, 409, 'This submission key was already used. Refresh the visit.');
      return visitView(slot,scope);
    }
    demand(Object.keys(slot.processed).length < 500, 429, 'This patient has reached the review limit.');
    try { slot.record = applyReview(slot.record, submission, scope); }
    catch (error) {
      throw new Fault(error.status ?? (/version|stale|concurrent|conflict|idempotency/i.test(error.message) ? 409 : 422), error.message);
    }
    const grants = submission.grants;
    if (!grants.care) slot.followup = null;
    else if (followup !== undefined) slot.followup = cleanText(followup, 500) || null;
    if (!grants.research) {
      slot.researchProfile = null;
    } else if (researchProfile !== undefined && researchProfile !== null) {
      const { area = null, age = null } = researchProfile;
      demand((area === null || boroughs.has(area)) && (age === null || (Number.isInteger(age) && age >= 0 && age <= 125)), 422,
        'Choose an available borough and enter a valid age, or leave these fields unknown.');
      slot.researchProfile = { area, age };
    }
    if (contact !== undefined) {
      demand([null, '', 'none', 'email', 'sms', 'call'].includes(contact), 422, 'Choose an available contact channel.');
      slot.contact = contact && contact !== 'none' ? contact : null;
    }
    slot.profileVersion=(slot.profileVersion??0)+1;slot.updatedAt=instant();
    cancelUnavailableIntakeInvitations(state,key,slot);
    Object.defineProperty(slot.processed, submission.idempotencyKey, {value: hash, enumerable: true, configurable: true});
    audit(state, 'visit.reviewed', session, scope.encounterId);
    return persist(visitView(slot,scope));
  }
  if (pathname === '/api/withdraw' && method === 'POST') {
    inRole(session, 'patient'); paired(session);
    const key=patientKey(session),slot=patientSlot(state,key,true),scope=visitScope(state,key);
    demand(['care', 'research', 'recontact'].includes(body.purpose), 422, 'Choose a valid withdrawal purpose.');
    if (body.purpose !== 'recontact') {
      (slot.denied??={})[body.purpose]=true;
      if(slot.record)slot.record = applyReview(slot.record, {scope, expectedVersion:slot.record.version, idempotencyKey:id(),
        grants:{...slot.record.grants, [body.purpose]:false}, findings:[]},scope);
    }
    if (body.purpose === 'care') slot.followup = null;
    else if (body.purpose === 'research') slot.researchProfile = null;
    else slot.contact = null;
    slot.profileVersion=(slot.profileVersion??0)+1;slot.updatedAt=instant();
    cancelUnavailableIntakeInvitations(state,key,slot);
    audit(state, 'grant.withdrawn.' + body.purpose, session, scope.encounterId);
    return persist(visitView(slot,scope));
  }
  if (pathname === '/api/brief' && method === 'GET') {
    inRole(session, 'clinician');
    const target=query.get('patientId');
    const available=entries(state).filter(([,slot])=>effectiveGrants(slot).care);
    const selected=target?available.find(([key])=>key===target):available.sort((a,b)=>(b[1].updatedAt??'').localeCompare(a[1].updatedAt??''))[0];
    if(target)demand(selected,404,'This visit is unavailable.');
    if(!selected)return { findings:[],chart:[],followup:null,discrepancies:[],version:0,profile:null };
    const [key,slot]=selected,scope=visitScope(state,key);
    const record=slot.profile?.fixture?null:slot.record;
    return {...buildBrief(record,scope,slot.followup),version:record?.version??slot.profileVersion??0,profile:enteredDetail(state,key,slot)};
  }
  if (pathname === '/api/catalog' && method === 'GET') { inRole(session, 'planner', 'admin'); return {...catalog,cohorts:cohorts(state)}; }
  if (pathname === '/api/signals' && method === 'GET') {
    inRole(session, 'planner', 'admin');const source=validSource(query.get('source')??'all');return {...getSignals(researchPool(state,source),10,source),source};
  }
  if (pathname === '/api/overview' && method === 'GET') {
    inRole(session, 'planner', 'admin');
    const population = frame(state);
    const consented = population.filter(person => person.consent);
    const contactable = consented.filter(person => person.channels.length);
    return { population: population.length, consented: consented.length, contactable: contactable.length,
      panels: state.panels.length, waves: state.waves.length, responses: state.waves.reduce((n,w) => n + waveView(w).counts.responded, 0),
      areas: [...boroughs].map(([area, label]) => ({ label, count: contactable.filter(person => person.area === area).length })),
      signals: getSignals(researchPool(state)).signals,
      channels: ['email','sms','call'].map(channel => ({channel,count:contactable.filter(person => person.channels.includes(channel)).length})) };
  }
  if (pathname === '/api/panels/preview' && method === 'POST') {
    inRole(session, 'planner');
    const preview = computePreview(state, safeSpec(body));
    state.previews = [...state.previews.slice(-9), preview];
    return persist({ ...preview.summary, id: preview.id });
  }
  if (pathname === '/api/panels/freeze' && method === 'POST') {
    inRole(session, 'planner');
    const prior = state.panels.find(panel => panel.previewId === body.previewId);
    if (prior) return panelView(prior);
    const preview = findItem(state.previews, body.previewId, 'Refresh the panel preview before freezing.');
    demand(preview.summary.status === 'feasible', 409, 'Resolve the preview constraints before freezing.');
    const fresh = computePreview(state, preview.summary.spec);
    demand(fresh.summary.snapshotId === preview.summary.snapshotId &&
      JSON.stringify(fresh.memberIds) === JSON.stringify(preview.memberIds), 409, 'Eligibility changed. Preview again before freezing.');
    demand(state.panels.length < 80, 429, 'This demo workspace has reached its panel limit.');
    const name = cleanText(body.name, 100) || catalog.presets.find(preset => preset.id === preview.summary.spec.presetId)?.label || 'Custom panel';
    const panel = { id: id(), previewId: preview.id, name, size: preview.memberIds.length, createdAt: instant(),
      memberIds: preview.memberIds, reserveIds: preview.reserveIds, summary: preview.summary };
    state.panels.unshift(panel);
    audit(state, 'panel.frozen', session, panel.id);
    return persist(panelView(panel));
  }
  if (pathname === '/api/panels' && method === 'GET') {
    inRole(session, 'planner');
    return { panels: state.panels.map(panel => ({ ...panelView(panel),
      releasedWaves: state.waves.filter(wave => wave.panelId === panel.id && wave.status !== 'draft').length })) };
  }
  const panelDelete = pathname.match(/^\/api\/panels\/([a-zA-Z0-9-]+)\/delete$/);
  if (panelDelete && method === 'POST') {
    inRole(session, 'planner');
    const panel = findItem(state.panels, panelDelete[1]);
    demand(!state.waves.some(wave => wave.panelId === panel.id && wave.status !== 'draft'), 409,
      'This panel has a released poll wave, so it is kept for the record.');
    state.panels = state.panels.filter(item => item.id !== panel.id);
    state.previews = state.previews.filter(preview => preview.id !== panel.previewId);
    state.waves = state.waves.filter(wave => wave.panelId !== panel.id);
    audit(state, 'panel.deleted', session, panel.id);
    return persist({ deleted: panel.id });
  }
  if (pathname === '/api/waves' && method === 'POST') {
    inRole(session, 'planner');
    demand(state.waves.length < 30, 429, 'This workspace has reached its wave limit.');
    const wave = newWave(findItem(state.panels, body.panelId), body);
    state.waves.unshift(wave);
    audit(state, 'wave.created', session, wave.id);
    return persist(summaryWithLabels(wave));
  }
  if (pathname === '/api/waves' && method === 'GET') {
    inRole(session, 'planner', 'outreach');
    return { waves: state.waves.map(wave => summaryWithLabels(wave, session.role === 'outreach')) };
  }
  const waveAction = pathname.match(/^\/api\/waves\/([a-zA-Z0-9-]+)\/(release|dispatch|simulate)$/);
  if (waveAction && method === 'POST') {
    inRole(session, 'outreach');
    const [, waveId, action] = waveAction;
    const wave = findItem(state.waves, waveId);
    const population = new Map(frame(state).map(person => [person.id, person]));
    if (action === 'release') {
      releaseWave(wave, findItem(state.panels, wave.panelId), population, state,
        (invitationId, expires) => store.issue(session.workspace, 'survey', invitationId, expires));
      if (body.dispatch !== false && Date.parse(wave.opensAt) <= Date.now()) dispatchWave(wave, population, state);
    } else if (action === 'dispatch') dispatchWave(wave, population, state);
    else simulateWave(wave, population, state);
    audit(state, 'wave.' + action, session, wave.id);
    return persist(summaryWithLabels(wave, true));
  }
  if (pathname === '/api/inbox' && method === 'GET') {
    inRole(session, 'outreach');
    const target = query.get('waveId');
    const channel = query.get('channel');
    const rows = state.waves.filter(wave => !target || wave.id === target).flatMap(wave =>
      wave.invitations.filter(inv => !channel || inv.channel === channel).map((inv, index) => ({
        id: inv.id, waveId: wave.id, channel: inv.channel, status: inv.status, url: '/?survey=' + inv.token,
        recipient: 'Fictional recipient ' + String(index + 1).padStart(3, '0'), invitation: neutralInvitation,
        script: inv.channel === 'call' ? neutralInvitation + ' May I read you the question?' : null,
      })));
    const limit = Math.min(250, Math.max(1, Number(query.get('limit') ?? 50) || 50));
    const offset = Math.max(0, Number(query.get('offset')) || 0);
    return { invitations: rows.slice(offset, offset + limit), total: rows.length };
  }
  throw new Fault(404, 'This operation does not exist.');
}
