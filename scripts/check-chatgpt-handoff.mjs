// Exercise the built Sites Worker and its D1 migrations locally. The authentication
// gateway and ChatGPT tool caller are represented by distinct, fictional principals.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../',import.meta.url));
const runtime = process.env.MINIFLARE_PATH ? pathToFileURL(resolve(process.env.MINIFLARE_PATH)).href : 'miniflare';
const {Miniflare} = await import(runtime);

async function launchBrowser() {
  if (process.env.BROWSER_PATH) return chromium.launch({executablePath:process.env.BROWSER_PATH});
  for (const channel of ['chrome','msedge',undefined]) {
    try { return await chromium.launch({channel}); } catch { /* Try the next installed browser. */ }
  }
  throw new Error('Install Chrome or Edge, or set BROWSER_PATH to your Chromium executable.');
}

const worker = new Miniflare({ modules:true, compatibilityDate:'2026-05-15',
  compatibilityFlags:['nodejs_compat'],scriptPath:resolve(root,'dist/server/index.js'),d1Databases:['DB'],cf:false });
let browser;
try {
  const db = await worker.getD1Database('DB');
  const migrations = resolve(root,'dist/.openai/drizzle');
  for (const file of (await readdir(migrations)).filter(name=>name.endsWith('.sql')).sort()) {
    for (const sql of (await readFile(resolve(migrations,file),'utf8')).split('--> statement-breakpoint')) {
      if (sql.trim()) await db.prepare(sql.trim()).run();
    }
  }
  const origin = (await worker.ready).origin;
  browser = await launchBrowser();

  async function call(actor,path,body) {
    const headers = {'oai-authenticated-user-id':actor};
    if (body !== undefined) headers['content-type']='application/json';
    const response = await worker.dispatchFetch(origin+path,{method:body===undefined?'GET':'POST',headers,body:JSON.stringify(body)});
    const data = await response.json();
    assert.equal(response.status,200,path+' '+(data.error || 'unexpected response'));
    return data;
  }

  async function openScenario(name) {
    const owner = 'owner-'+name, patient = 'patient-'+name;
    await call(owner,'/api/session');
    const visit = await call(owner,'/api/visits',{});
    await call(patient,'/api/pair',{token:visit.token,verificationCode:visit.verificationCode});
    const context = await browser.newContext({extraHTTPHeaders:{'oai-authenticated-user-id':patient}});
    context.setDefaultTimeout(10_000);
    // Use the local gateway identity only for the local worker.
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const errors = [];
    context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
    const original = await context.newPage();
    await original.goto(origin+'/#intake');
    await original.getByRole('button',{name:/^Use ChatGPT context/i}).click();
    await original.getByRole('button',{name:/Enable one ChatGPT draft/i}).click();
    await original.getByText('Ready for one draft',{exact:true}).waitFor();
    return {owner,patient,context,original,errors};
  }

  async function prepare(patient,statements) {
    const rpc = await call(patient,'/mcp',{jsonrpc:'2.0',id:17,method:'tools/call',params:{
      name:'prepare_visit_review',arguments:{synthetic:true,statements},
    }});
    assert(!rpc.result.isError,rpc.result.content[0].text);
    const result = rpc.result.content.map(c=>c.text ?? '').join('\n');
    const match = result.match(/\]\((https?:\/\/[^)\s]+)\)/);
    assert(match,'The tool must return a clickable review link.');
    const link = new URL(match[1]);
    assert.equal(link.origin,origin);
    assert.equal(link.pathname,'/');
    assert.match(link.search,/^\?review=[0-9a-f]{64}$/);
    assert.equal(link.hash,'');
    for (const s of statements) assert(!result.includes(s),'The tool response exposed draft text outside Wardlight.');
    assert.equal((await call(patient,'/api/visit')).findings.length,0,'The draft was recorded before patient review.');
    return link.href;
  }

  async function saveFirst(page,scenario,statements) {
    await page.getByRole('heading',{name:'Review each excerpt'}).waitFor();
    const excerpts = await page.locator('article blockquote').allTextContents();
    assert.deepEqual(excerpts,statements);
    const review = page.getByRole('combobox',{name:/^Review decision for excerpt 1\b/});
    assert.equal(await review.inputValue(),'skip');
    await review.selectOption('accept');
    await page.getByRole('button',{name:'Continue to sharing'}).click();
    await page.getByRole('checkbox',{name:/Use for visit care/}).check();
    await page.getByRole('button',{name:'Submit sharing choices'}).click();
    await page.getByRole('heading',{name:'Sharing choices saved'}).waitFor();
    const stored = await call(scenario.patient,'/api/visit');
    assert.equal(stored.findings.length,1);
    assert.equal(stored.findings[0].quote,statements[0]);
    assert.equal(stored.findings[0].speaker,'assistant');
    assert.deepEqual(stored.findings[0].purposes,['care']);
    await call(scenario.owner,'/api/role',{role:'clinician'});
    const brief = await call(scenario.owner,'/api/brief');
    assert.deepEqual(brief.findings.map(f=>f.value),[statements[0]]);
    assert.deepEqual(scenario.errors,[]);
  }

  const linked = await openScenario('link');
  try {
    const statements = ['The fictional patient mentioned morning headaches.','The fictional patient mentioned a sleep diary.'];
    const link = await prepare(linked.patient,statements);
    const review = await linked.context.newPage();
    await review.goto(link);
    await saveFirst(review,linked,statements);
    assert(!review.url().includes('review='),'The review capability should be removed from the address bar.');
    console.log('Passed short tool link, explicit review, and care-only clinical save through Chromium, workerd and D1.');
  } finally {await linked.context.close()}

  const fallback = await openScenario('tab');
  try {
    const statements = ['The fictional patient tried an earlier bedtime.'];
    await fallback.original.getByRole('button',{name:'Open my draft'}).click();
    await fallback.original.getByText(/ChatGPT has not prepared this draft yet/).waitFor();
    await prepare(fallback.patient,statements);
    const older = await fallback.context.newPage();
    await older.addInitScript(()=>{
      window.__legacyDecodeCount=0;
      const original=window.atob;
      window.atob=function(...args){window.__legacyDecodeCount++;return original.apply(this,args)};
    });
    const legacy = new URL(origin+'/?handoff=1');
    legacy.hash = new URLSearchParams({ticket:Buffer.alloc(32,1).toString('base64url'),
      iv:Buffer.alloc(12,2).toString('base64url'),draft:'damaged...cipher!'}).toString();
    await older.goto(legacy.href);
    await older.getByRole('heading',{name:'ChatGPT draft unavailable'}).waitFor();
    const message = await older.locator('main').innerText();
    assert.doesNotMatch(message,/\batob\b|InvalidCharacterError|base64|correctly encoded/i);
    assert.equal(await older.evaluate(()=>window.__legacyDecodeCount),0,'A legacy URL invoked the browser base64 decoder.');
    await older.getByRole('link',{name:'Return to ChatGPT setup'}).click();
    await older.getByRole('button',{name:'Enable a fresh draft'}).waitFor();
    await fallback.original.bringToFront();
    await fallback.original.getByRole('button',{name:/Open my draft/i}).click();
    await saveFirst(fallback.original,fallback,statements);
    console.log('Passed actionable recovery from a malformed legacy URL and opening the pending draft in the original patient tab.');
  } finally {await fallback.context.close()}
} finally {
  if (browser) await browser.close();
  await worker.dispose();
}
