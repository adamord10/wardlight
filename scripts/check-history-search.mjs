import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { createDemoServer } from '../src/server/main.mjs';

const approved = 'I get hives after eating cashews.';
const work = 'I work as a night librarian.';
const unrelated = 'I catalogued my collection of paper cranes on the green shelf.';
const besideQuote = 'The board game pieces are in the purple tin.';
const alternateBranch = 'My headache disappeared aboard the fictional moon ferry.';
const privateTitles = ['Paper lantern afternoon', 'Orchid notebook 9481', 'Teal tin 7319'];
const fileName = 'private-file-name-4902.json';

function node(id, parent, text) {
  return {id, parent, message:{id, author:{role:'user'}, recipient:'all', create_time:1796140800,
    content:{content_type:'text',parts:[text]}}};
}

// The selected branch includes a profile fact beside an unrelated sentence. A second thread records work.
const archive = [
  {id:'thread-a',title:privateTitles[0],current_node:'a1',mapping:{root:{id:'root',parent:null,message:null},
    a1:node('a1','root',unrelated)}},
  {id:'thread-b',title:privateTitles[1],current_node:'b1',mapping:{root:{id:'root',parent:null,message:null},
    b1:node('b1','root',approved + ' ' + besideQuote), alternate:node('alternate','root',alternateBranch)}},
  {id:'thread-c',title:privateTitles[2],current_node:'c1',mapping:{root:{id:'root',parent:null,message:null},
    c1:node('c1','root',work)}},
];

async function launch() {
  if (process.env.BROWSER_PATH) return chromium.launch({executablePath:process.env.BROWSER_PATH});
  for (const channel of ['chrome','msedge',undefined]) {
    try { return await chromium.launch({channel}); } catch { /* Try the next configured browser. */ }
  }
  throw new Error('Install Chrome or Edge, or set BROWSER_PATH to your Chromium executable.');
}

function captureRequests(context) {
  const requests = [];
  context.on('request', request => requests.push({method:request.method(),url:request.url(),
    headers:request.headers(),body:request.postData() ?? ''}));
  return requests;
}

function assertDeviceOnly(requests, origin, privateText) {
  for (const request of requests) {
    const url = new URL(request.url);
    assert.equal(url.origin,origin,'Unexpected external request during local search.');
    assert.equal(request.method,'GET','The browser wrote to the network before approval.');
    assert.equal(url.search,'','Local search added request parameters before approval.');
    assert(!url.pathname.startsWith('/api/'),'Local history search contacted the Wardlight API before approval.');
    assert.match(url.pathname,/^\/(?:[a-z0-9_.-]+\.mjs|src\/intake\/[a-z0-9_.-]+\.mjs)$/i,'Unexpected network resource during local history search.');
    assert.equal(request.body,'');
    assertNoPrivateText(request, privateText);
  }
}

function assertNoPrivateText(request, values) {
  const actual = JSON.stringify(request);
  for (const value of values) {
    for (const form of [value,encodeURIComponent(value),Buffer.from(value).toString('base64')]) {
      assert(!actual.includes(form),'An unapproved source value left the browser.');
    }
  }
}

async function pairedPage(browser,origin) {
  const context = await browser.newContext({viewport:{width:412,height:915},isMobile:true,hasTouch:true});
  context.setDefaultTimeout(12_000);
  const requests = captureRequests(context);
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror',error => pageErrors.push(error.message));
  await page.goto(origin+'/#intake');
  await page.getByRole('button',{name:'Open fictional visit'}).click();
  const toggle=page.locator('summary').filter({hasText:'Other ways to add information'});
  await toggle.waitFor();
  assert.equal(await toggle.evaluate(summary=>summary.parentElement.open),false);
  assert.equal(await page.getByRole('button',{name:/^Use ChatGPT context/i}).count(),0);
  assert.equal(await page.getByRole('button',{name:/^Open Adam’s demo/}).count(),1);
  assert.equal(await page.getByRole('button',{name:/^Search chat history/i}).count(),0);
  await toggle.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button',{name:/^Search chat history/i}).waitFor();
  return {page,context,requests,pageErrors};
}

async function sampleRun(browser,origin) {
  const {page,context,requests,pageErrors} = await pairedPage(browser,origin);
  try {
    const start = requests.length;
    await page.getByRole('button',{name:/^Open Adam’s demo/i}).click();
    await page.getByRole('button',{name:'Save profile'}).waitFor();
    await page.locator('[data-field="displayName"]').getByText('Adam',{exact:true}).waitFor();
    await page.locator('[data-field="visitReason"]').getByText(/suspects.*Achilles/).first().waitFor();
    await page.locator('[data-field="school"]').getByText(/Brigham Young/).first().waitFor();
    const sampleValues=await page.locator('.fact-value p').allTextContents();
    assertDeviceOnly(requests.slice(start),origin,sampleValues.filter(s=>s.length>20));
    const stored=await page.evaluate(async()=> (await fetch('/api/profile')).json());
    assert.equal(stored.version,0);
    assert.deepEqual(pageErrors,[]);
    console.log('Passed the local Adam demo without a ChatGPT connection or a write before Save.');
  } finally { await context.close(); }
}

async function uploadedArchive(browser,origin) {
  const {page,context,requests,pageErrors} = await pairedPage(browser,origin);
  const privateText = [...privateTitles,fileName,unrelated,besideQuote,alternateBranch];
  try {
    const start = requests.length;
    await page.getByRole('button',{name:/^Search chat history/i}).click();
    await page.getByLabel(/^Choose a ChatGPT export/i).setInputFiles({
      name:fileName, mimeType:'application/json',buffer:Buffer.from(JSON.stringify(archive)),
    });
    await page.getByRole('button',{name:'Save profile'}).waitFor();
    await page.getByText(/3 conversations searched/).waitFor();
    const allergy=page.locator('[data-field="allergies"]');
    await allergy.getByText(approved,{exact:true}).first().waitFor();
    await page.locator('[data-field="occupation"]').getByText('a night librarian',{exact:true}).waitFor();
    for(const text of privateText)assert(!(await page.locator('main').textContent()).includes(text));
    assertDeviceOnly(requests.slice(start),origin,[approved,work,...privateText]);
    const submitAt=requests.length;
    await page.getByRole('button',{name:'Save profile'}).click();
    await page.getByText('Profile saved',{exact:true}).waitFor();
    const after=requests.slice(submitAt), writes=after.filter(r=>r.method!=='GET');
    assert.equal(writes.length,1);
    assert.equal(writes[0].url,origin+'/api/profile');
    for(const request of after)assertNoPrivateText(request,privateText);
    const profile=JSON.parse(writes[0].body);
    const entry=profile.facts.find(f=>f.field==='allergies');
    assert.equal(entry.source,'archive');
    assert.equal(entry.evidence.excerpt,approved);
    assert.equal(entry.evidence.speaker,'patient');
    assert.equal(entry.evidence.locator,'thread-b/b1');
    assert(profile.facts.some(f=>f.field==='occupation'&&f.evidence.excerpt===work));
    assert(!writes[0].body.includes('"mapping"'));
    await page.getByRole('button',{name:'Open visit brief'}).click();
    await page.locator('[data-topic="medication"] > summary').click();
    await page.locator('[data-field="allergies"]').getByText(approved,{exact:true}).first().waitFor();
    assert.deepEqual(pageErrors,[]);
    console.log('Passed three-thread archive, sentence and branch privacy, one explicit save, and clinician source provenance.');
  } finally { await context.close(); }
}

async function selectedAndPasted(browser,origin) {
  const {page,context,requests,pageErrors}=await pairedPage(browser,origin);
  try {
    const start=requests.length;
    await page.getByRole('button',{name:/^Import selected chats/}).click();
    await page.getByLabel(/^ChatGPT export ZIP or conversation JSON/).setInputFiles({
      name:fileName,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(archive)),
    });
    await page.getByRole('combobox',{name:/^Conversation(?! branch)/}).selectOption({label:privateTitles[1]});
    await page.getByRole('button',{name:'Use selected thread'}).click();
    await page.locator('[data-field="allergies"]').getByText(approved,{exact:true}).first().waitFor();
    assert.equal(await page.locator('[data-field="occupation"]').count(),0);
    await page.getByRole('button',{name:'Discard draft'}).click();
    await page.locator('summary').filter({hasText:'Other ways to add information'}).click();
    await page.getByRole('button',{name:/^Bring an AI answer/}).click();
    const summary='The fictional patient described having difficulty staying asleep.';
    await page.getByLabel('Selected text').fill(summary);
    await page.getByRole('button',{name:'Add to profile draft'}).click();
    const fact=page.locator('[data-field="clinicalNarrative"]');
    await fact.getByText(summary,{exact:true}).waitFor();
    await fact.getByText('ChatGPT context',{exact:true}).waitFor();
    assertDeviceOnly(requests.slice(start),origin,[fileName,...privateTitles,summary,approved]);
    assert.deepEqual(pageErrors,[]);
    console.log('Passed single-thread import and pasted AI summary through the source menu.');
  }finally{await context.close()}
}

const browser = await launch();
const server = createDemoServer({file:':memory:',databaseUrl:null,publicOrigin:null});
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  await sampleRun(browser,origin);
  await uploadedArchive(browser,origin);
  await selectedAndPasted(browser,origin);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
