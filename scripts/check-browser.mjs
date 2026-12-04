import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { createDemoServer } from '../src/server/main.mjs';
import { adamDemoFacts, adamDemoId } from '../src/intake/adam-demo.mjs';
async function openBrowser() {
  if (process.env.BROWSER_PATH) {
    return chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  }
  for (const channel of ['chrome', 'msedge', undefined]) {
    try { return await chromium.launch({ channel, headless: true }); } catch { /* try the next installation */ }
  }
  throw new Error('Install Chrome or Edge, or set BROWSER_PATH to a Chromium executable.');
}

async function readAggregate(page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/overview');
    if (!response.ok) throw new Error('Could not read the planner aggregate.');
    return response.json();
  });
}

// The URL encoded in the QR is also supplied as an accessible link. Open it in a separate mobile cookie jar.
async function patientToPlanner({ desktop, phone, origin }) {
  await desktop.goto(origin + '/#overview');
  await desktop.getByRole('heading', { name: 'Community overview' }).waitFor().catch(async error => {
    throw new Error('Planner workspace did not open. ' + (await desktop.locator('main').innerText()).slice(0,240), {cause:error});
  });
  const before = await readAggregate(desktop);
  const inviteResponse = desktop.waitForResponse(response =>
    response.url().endsWith('/api/visits') && response.request().method() === 'POST');
  await desktop.getByRole('button', { name: 'Pair a phone' }).click();
  const invite = await (await inviteResponse).json();
  const dialog = desktop.getByRole('dialog');
  assert.equal(await dialog.locator('.qrbox svg').count(), 1);
  const link = await dialog.getByRole('link', { name: 'Open patient link' }).getAttribute('href');
  assert.equal(new URL(link).searchParams.get('pair'), invite.token);
  await phone.goto(link);
  await phone.getByLabel('Check-in code').fill(invite.verificationCode);
  await phone.getByRole('button', { name: 'Verify visit' }).click();

  await phone.getByRole('heading',{name:'Patient profile',exact:true}).waitFor();
  assert.equal(await phone.getByRole('link',{name:'Visit brief'}).count(),0);
  const initial=await phone.evaluate(async()=> (await fetch('/api/profile')).json());
  assert.equal(initial.version,0);
  assert(initial.chartFacts.some(f=>f.field==='medicationList'));
  const alternatives=phone.locator('summary').filter({hasText:'Other ways to add information'});
  await phone.getByRole('button',{name:'Show missing fields'}).click();
  await phone.getByRole('heading',{name:'Missing details'}).waitFor();
  await phone.getByRole('button',{name:'Show all fields'}).click();
  await alternatives.click();
  await phone.getByRole('button',{name:/^Patient form/}).click();
  const correction='The fictional patient has trouble collecting a prescription after work.';
  await phone.getByLabel('Reason for visit',{exact:true}).first().fill('Discuss a prescription refill');
  await phone.getByLabel('Symptom timeline',{exact:true}).first().fill('Started this week');
  await phone.getByLabel('Additional visit context',{exact:true}).first().fill(correction);
  await phone.getByLabel('Age',{exact:true}).first().fill('37');
  await phone.getByLabel('Borough',{exact:true}).first().selectOption('queens');
  await phone.getByLabel('Pharmacy hours',{exact:true}).first().check();
  await phone.getByLabel('Preferred contact channel').selectOption('sms');
  await phone.getByLabel('Chart medication list',{exact:true}).first().fill('Fictional medication list correction');
  await phone.getByRole('button',{name:'Save profile'}).click();
  await phone.getByText('Profile saved',{exact:true}).waitFor();
  await phone.getByText(/listed in Patient directory/).waitFor();
  const persisted=await phone.evaluate(async()=> (await fetch('/api/profile')).json());
  assert.equal(persisted.version,1);
  assert.equal(persisted.contact,'sms');
  assert(persisted.facts.some(f=>f.value===correction&&f.source==='patient'));
  assert.equal(persisted.fixture,undefined);
  assert(persisted.conflicts.some(c=>c.field==='medicationList'));

  await dialog.getByRole('button', { name: 'Close' }).click();
  const after = await readAggregate(desktop);
  assert.equal(after.consented, before.consented + 1);
  assert.equal(after.contactable, before.contactable + 1);
  assert.equal(after.signals.find(s => s.id === 'pharmacy').contributors,
    before.signals.find(s => s.id === 'pharmacy').contributors + 1);
  await desktop.getByRole('link', { name: 'Visit brief', exact: true }).click();
  await desktop.getByRole('heading', { name: 'Needs reconciliation', exact: true }).waitFor();
  const visit=desktop.locator('details[data-topic="visit"]');
  await visit.locator('summary').click();
  await visit.locator('.brief-entry').filter({hasText:'Reason for visit'}).getByText('Patient entry',{exact:true}).first().waitFor();
  await visit.locator('.brief-entry').filter({hasText:'Symptom timeline'}).getByText('Patient entry',{exact:true}).first().waitFor();
  await visit.getByText(correction, { exact: true }).waitFor();
  const medication=desktop.locator('details[data-topic="medication"]');
  await medication.locator('summary').click();
  await medication.locator('.brief-entry').getByText('Fictional medication list correction',{exact:true}).waitFor();
  assert.equal(await desktop.getByRole('button',{name:'Save profile'}).count(),0);
  console.log('Passed paired mobile profile, corrected fields, chart reconciliation and planner aggregate increment.');
}

async function panelToSurvey({ desktop, workstation }) {
  await desktop.getByRole('link', { name: 'Panel builder' }).click();
  await desktop.getByRole('button', { name: 'Freeze panel' }).click();
  await desktop.getByRole('button', { name: 'Open poll waves' }).first().waitFor();
  await desktop.getByRole('link', { name: 'Community signals' }).click();
  await desktop.getByRole('button', { name: 'Draft follow-up poll' }).first().click();
  await desktop.getByRole('button', { name: 'Save draft wave' }).click();
  await desktop.getByRole('button', { name: 'Open delivery inbox' }).click();
  await desktop.getByRole('button', { name: 'Release wave' }).click();
  await desktop.getByRole('button', { name: 'Dispatch invitations' }).click();
  await desktop.getByRole('button', { name: 'Simulate attrition' }).click();

  await desktop.getByLabel('Channel filter').selectOption('email');
  const survey = await workstation.newPage();
  const open = desktop.getByRole('link', { name: 'Open survey' }).first();
  const url = new URL(await open.getAttribute('href'), desktop.url());
  await survey.goto(url.href);
  await survey.getByLabel('Yes', { exact: true }).check();
  await survey.getByRole('button', { name: 'Submit answer' }).click();
  await survey.getByRole('button', { name: 'Correct answer' }).click();
  await survey.getByLabel('No', { exact: true }).check();
  await survey.getByRole('button', { name: 'Save correction' }).click();
  await survey.getByText('Answer recorded').waitFor();

  await desktop.getByLabel('Channel filter').selectOption('call');
  const call = desktop.getByRole('link', { name: 'Record phone reply' }).first();
  await survey.goto(new URL(await call.getAttribute('href'), desktop.url()).href);
  await survey.getByLabel('Yes', { exact: true }).check();
  await survey.getByRole('button', { name: 'Submit answer' }).click();
  await survey.getByText('Answer recorded').waitFor();
  await survey.getByRole('button', { name: 'Opt out of future contact' }).click();
  await survey.getByRole('button', { name: 'Confirm opt-out' }).click();
  await survey.getByText('Contact preference updated').waitFor();

  await desktop.getByRole('button', { name: 'View wave results' }).click();
  await desktop.getByRole('heading', { name: 'Who responded?' }).waitFor();
  const { waves } = await desktop.evaluate(async () => (await fetch('/api/waves')).json());
  const [wave] = waves;
  assert.equal(wave.counts.invited, 250);
  assert.equal(wave.counts.responded, 2);
  assert.ok(wave.counts.simulated > 0);
  assert.equal(wave.answers.No, 1);
  assert.equal(wave.answers.Yes, 1);
  console.log('Passed frozen 250-person panel, poll release, test delivery, link and phone replies, corrections, opt-out, and separate scenario counts.');
}

// These are independent local rehearsal identities. Hosted sign-in needs separate real site accounts.
async function testThreeDeviceHandoff({owner, clinician, patient, origin}) {
  await owner.goto(origin + '/#team');
  await owner.getByLabel('Assigned role').selectOption('clinician');
  await owner.getByRole('button', {name:'Create role invitation'}).click();
  const invitation = owner.locator('.receipt').filter({hasText:'Invitation ready'});
  const joinUrl = new URL(await invitation.locator('.mono').innerText());
  assert.equal(joinUrl.origin, origin);
  assert.ok(joinUrl.searchParams.has('join'));
  await clinician.goto(joinUrl.href);
  await clinician.getByRole('button', {name:'Accept role invitation'}).click();
  await clinician.getByRole('heading', {name:'Visit brief', exact:true}).waitFor();
  await clinician.getByText('Awaiting patient profile').waitFor();
  assert.equal(await clinician.getByRole('link', {name:'Panel builder'}).count(), 0);
  assert.equal(await clinician.getByRole('link', {name:'Team access'}).count(), 0);
  await clinician.goto(origin + '/#panels');
  await clinician.getByRole('heading', {name:'Visit brief', exact:true}).waitFor();
  assert.deepEqual(await clinician.evaluate(async () => (await (await fetch('/api/session')).json()).roles), ['clinician']);

  await clinician.getByRole('button', {name:'Pair a phone'}).click();
  const dialog = clinician.getByRole('dialog');
  await dialog.getByRole('heading', {name:'Pair a patient device'}).waitFor();
  assert.equal(await dialog.locator('.qrbox svg').count(), 1);
  const pairingCode = await dialog.locator('p strong').innerText();
  const patientUrl = await dialog.getByRole('link', {name:'Open patient link'}).getAttribute('href');
  await patient.goto(patientUrl);
  await patient.getByLabel('Check-in code').fill(pairingCode);
  await patient.getByRole('button', {name:'Verify visit'}).click();
  await patient.getByRole('button',{name:'Add Additional visit context'}).click();
  const answer='I tried an earlier bedtime twice this week.';
  await patient.getByLabel('Additional visit context',{exact:true}).fill(answer);
  await patient.getByRole('button',{name:'Save profile'}).click();
  await patient.getByText('Profile saved',{exact:true}).waitFor();
  assert.equal(await patient.getByRole('link', {name:'Visit brief', exact:true}).count(), 0);
  assert.deepEqual(await patient.evaluate(async () => (await (await fetch('/api/session')).json()).roles), ['patient']);

  await dialog.getByRole('button', {name:'Close'}).click();
  await clinician.reload();
  await clinician.locator('details[data-topic="visit"] summary').getByText(answer, {exact:true}).waitFor();
  const clinicianSession = await clinician.evaluate(async () => (await (await fetch('/api/session')).json()));
  assert.equal(clinicianSession.role, 'clinician');
  assert.deepEqual(clinicianSession.roles, ['clinician']);
  assert.equal(clinicianSession.owner, false);
  console.log('Passed three simulated local identities: owner invited clinician, clinician paired a patient, and the care-only brief reached the assigned clinician.');
}

async function testTargetedBrief({clinician,patient,origin,browser}) {
  async function save(path,context,data) {
    const response=await context.request.post(origin+'/api/'+path,{data});
    assert.equal(response.ok(),true,path+' returned '+response.status());
    return response.json();
  }
  const device=patient.context();
  const saved=await (await device.request.get(origin+'/api/profile')).json();
  const facts=adamDemoFacts();
  const adam=await save('profile',device,{expectedVersion:saved.version,facts,fixture:adamDemoId});
  const otherDevice=await browser.newContext();
  try {
    const invite=await save('visits',clinician.context(),{});
    await save('pair',otherDevice,{token:invite.token,verificationCode:invite.verificationCode});
    await save('profile',otherDevice,{expectedVersion:0,facts:[{field:'displayName',source:'patient',value:'Different fictional visit'}]});
    const latest=await (await clinician.context().request.get(origin+'/api/brief')).json();
    assert.equal(latest.profile.label,'Different fictional visit');

    const href=origin+'/#brief?patientId='+encodeURIComponent(adam.id);
    await clinician.goto(href);
    await clinician.getByRole('heading',{name:'Adam',exact:true}).waitFor();
    assert.equal(await clinician.getByText('Different fictional visit',{exact:true}).count(),0);
    await clinician.locator('[data-topic="visit"] summary').getByText(facts.find(f=>f.field==='visitReason').value,{exact:true}).waitFor();
    const recoverySummary=clinician.locator('[data-topic="mobility"] summary');
    for(const field of ['symptomTimeline','rehabilitation']) await recoverySummary.getByText(facts.find(f=>f.field===field).value,{exact:true}).waitFor();
    const topicFor={symptoms:'mobility',symptomTimeline:'mobility',rehabilitation:'mobility',sleep:'sleep',exercise:'routines',
      food:'routines',purchases:'routines',school:'work',employer:'work',household:'home'};
    for(const id of new Set(Object.values(topicFor))) {
      const topic=clinician.locator('[data-topic="'+id+'"]');
      const toggle=topic.locator('summary');
      await toggle.focus();await toggle.press('Enter');
      for(const fact of facts.filter(f=>topicFor[f.field]===id)) {
        const entry=topic.locator('.brief-entry').filter({has:clinician.getByText(fact.value,{exact:true})});
        await entry.getByText(fact.context,{exact:true}).waitFor();
        await entry.getByText('Fictional example',{exact:true}).waitFor();
      }
      await toggle.press('Space');
      assert.equal(await topic.getAttribute('open'),null);
    }
    await clinician.locator('details.brief-missing > summary').click();
    await clinician.locator('details.brief-missing').getByText('Tests and results',{exact:true}).waitFor();
    assert.equal(await clinician.getByRole('heading',{name:'Chart evidence',exact:true}).count(),0);

    const editedSleep={field:'sleep',value:'Six hours on early mornings',source:'patient',context:{timing:'Only during the early shift'},
      evidence:{speaker:'patient',excerpt:'I get six hours when I start early.',locator:'Fictional rehearsal note 4',sourceDate:'2026-12-01'}};
    await save('profile',device,{expectedVersion:adam.version,facts:[...facts.filter(f=>f.field!=='sleep'),editedSleep]});
    await clinician.reload();
    const sleep=clinician.locator('[data-topic="sleep"]');
    await sleep.locator('summary').getByText(editedSleep.value,{exact:true}).waitFor();
    await sleep.locator('summary').click();
    for(const text of [editedSleep.context.timing,'Patient entry',editedSleep.evidence.excerpt]) await sleep.locator('.brief-entry').getByText(text,{exact:true}).waitFor();
    assert.match(await sleep.innerText(),/Fictional rehearsal note 4 · 2026-12-01/);
    assert.equal(await sleep.getByText(facts.find(f=>f.field==='sleep').value,{exact:true}).count(),0);
    await save('withdraw',device,{purpose:'care'});
    await clinician.reload();
    await clinician.getByRole('heading',{name:'Visit unavailable',exact:true}).waitFor();
    assert.equal(await clinician.locator('.brief-topic').count(),0);
    console.log('Passed patient-specific saved brief, keyboard topic details, unverified boot and injury history, saved corrections with evidence, and withdrawal.');
  } finally {await otherDevice.close();}
}

const browser = await openBrowser();
const server = createDemoServer({ file: ':memory:', databaseUrl: null, publicOrigin: null });
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const workstation = await browser.newContext({ viewport: {width: 1360, height: 840} });
  const handset = await browser.newContext({ viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true });
  const pageErrors = [];
  for (const context of [workstation, handset]) {
    context.setDefaultTimeout(12_000);
    context.on('page', page => page.on('pageerror', error => pageErrors.push(error.message)));
  }
  const desktop = await workstation.newPage(), phone = await handset.newPage();
  await patientToPlanner({ desktop, phone, origin });
  await panelToSurvey({ desktop, workstation });
  const pilot = [];
  for (const options of [{}, {}, {viewport:{width:390,height:844},isMobile:true,hasTouch:true}]) {
    const context = await browser.newContext(options);
    context.setDefaultTimeout(12_000);
    context.on('page', page => page.on('pageerror', error => pageErrors.push(error.message)));
    pilot.push(await context.newPage());
  }
  await testThreeDeviceHandoff({owner:pilot[0], clinician:pilot[1], patient:pilot[2], origin});
  await testTargetedBrief({clinician:pilot[1],patient:pilot[2],origin,browser});
  assert.deepEqual(pageErrors, []);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
