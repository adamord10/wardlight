import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { createDemoServer } from '../src/server/main.mjs';

const approved = 'I have had a headache every morning for three days.';
const withheld = 'I tried going to bed earlier, but my headaches continued.';
const unrelated = 'I catalogued my collection of paper cranes on the green shelf.';
const besideQuote = 'The board game pieces are in the purple tin.';
const alternateBranch = 'My headache disappeared aboard the fictional moon ferry.';
const privateTitles = ['Paper lantern afternoon', 'Orchid notebook 9481', 'Teal tin 7319'];
const fileName = 'private-file-name-4902.json';

function node(id, parent, text) {
  return {id, parent, message:{id, author:{role:'user'}, recipient:'all', create_time:1796140800,
    content:{content_type:'text',parts:[text]}}};
}

// First thread is unrelated. The target is an approved sentence from the middle thread,
// with unrelated text in the same original message and a sibling off the active branch.
const archive = [
  {id:'thread-a',title:privateTitles[0],current_node:'a1',mapping:{root:{id:'root',parent:null,message:null},
    a1:node('a1','root',unrelated)}},
  {id:'thread-b',title:privateTitles[1],current_node:'b1',mapping:{root:{id:'root',parent:null,message:null},
    b1:node('b1','root',approved + ' ' + besideQuote), alternate:node('alternate','root',alternateBranch)}},
  {id:'thread-c',title:privateTitles[2],current_node:'c1',mapping:{root:{id:'root',parent:null,message:null},
    c1:node('c1','root',withheld)}},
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
  await page.getByRole('button',{name:/^Search chat history/i}).waitFor();
  return {page,context,requests,pageErrors};
}

async function sampleRun(browser,origin) {
  const {page,context,requests,pageErrors} = await pairedPage(browser,origin);
  try {
    const start = requests.length;
    await page.getByRole('button',{name:/^Search chat history/i}).click();
    await page.getByRole('button',{name:/^Search fictional chat history/i}).click();
    await page.getByRole('heading',{name:'Review each excerpt'}).waitFor();
    await page.getByText(/4 of 4 conversations searched · 2 with matches · 5 excerpts shown/).waitFor();
    const quotes = await page.locator('article blockquote').allTextContents();
    assert.equal(quotes.length,5);
    assert(quotes.some(text => /headache/i.test(text)));
    assert(quotes.some(text => /pharmacy|prescription/i.test(text)),'The search missed the related pharmacy conversation.');
    const choices = await page.getByRole('combobox',{name:/Review decision for excerpt/}).all();
    assert.equal(choices.length,quotes.length);
    for (const choice of choices) assert.equal(await choice.inputValue(),'skip');
    assertDeviceOnly(requests.slice(start),origin,quotes);
    assert.deepEqual(pageErrors,[]);
    console.log('Passed mobile stage search: one click searched the fictional archive and left every finding awaiting patient review.');
  } finally { await context.close(); }
}

async function uploadedArchive(browser,origin) {
  const {page,context,requests,pageErrors} = await pairedPage(browser,origin);
  const privateText = [...privateTitles,fileName,withheld,unrelated,besideQuote,alternateBranch];
  try {
    const start = requests.length;
    await page.getByRole('button',{name:/^Search chat history/i}).click();
    await page.getByLabel(/^Choose a ChatGPT export/i).setInputFiles({
      name:fileName, mimeType:'application/json',buffer:Buffer.from(JSON.stringify(archive)),
    });
    await page.getByRole('heading',{name:'Review each excerpt'}).waitFor();
    await page.getByText(/3 of 3 conversations searched · 2 with matches · 2 excerpts shown/).waitFor();
    const articles = page.locator('article').filter({has:page.locator('blockquote')});
    const quotes = await articles.locator('blockquote').allTextContents();
    assert(quotes.includes(approved),'The headache onset was absent from automatic results.');
    assert(quotes.includes(withheld),'A second matching conversation was missed.');
    for (const quote of [unrelated,besideQuote,alternateBranch]) {
      assert(!quotes.some(found => found.includes(quote)),'An unrelated sentence or inactive branch was presented as a match.');
    }
    const selected = articles.filter({has:page.getByText(approved,{exact:true})});
    await selected.getByLabel(/Review decision for excerpt/).selectOption('accept');
    await page.getByRole('button',{name:'Continue to sharing'}).click();
    await page.getByRole('checkbox',{name:/Use for visit care/}).check();
    assertDeviceOnly(requests.slice(start),origin,[approved,...privateText]);
    const submitAt = requests.length;
    await page.getByRole('button',{name:'Submit sharing choices'}).click();
    await page.getByRole('heading',{name:'Sharing choices saved'}).waitFor();
    const after = requests.slice(submitAt);
    const writes = after.filter(r => r.method !== 'GET');
    assert.equal(writes.length,1,'Expected one explicit review commit.');
    assert.equal(writes[0].method,'POST');
    assert.equal(writes[0].url,origin+'/api/review');
    for (const r of after) assertNoPrivateText(r,privateText);
    const review = JSON.parse(writes[0].body);
    assert.equal(review.findings.length,1);
    const [finding] = review.findings;
    assert.equal(finding.quote,approved);
    assert.equal(finding.value,approved);
    assert.equal(finding.speaker,'patient');
    assert.equal(finding.source,'ChatGPT export');
    assert.deepEqual(finding.purposes,['care']);
    assert.equal(finding.locator,'thread-b/b1');
    assert.deepEqual(review.grants,{care:true,research:false});
    assert(!writes[0].body.includes('"mapping"'));
    await page.getByRole('button',{name:'Open visit brief'}).click();
    await page.getByText(approved,{exact:true}).first().waitFor();
    assert.equal(await page.getByText(withheld,{exact:true}).count(),0);
    assert.deepEqual(pageErrors,[]);
    console.log('Passed uploaded JSON search across three conversations. Zero API calls before approval, exactly one authorized excerpt submitted, and its original wording reached the clinician brief.');
  } finally { await context.close(); }
}

const browser = await launch();
const server = createDemoServer({file:':memory:',databaseUrl:null,publicOrigin:null});
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  await sampleRun(browser,origin);
  await uploadedArchive(browser,origin);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
