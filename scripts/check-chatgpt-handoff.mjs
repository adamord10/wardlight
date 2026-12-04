// Exercise the built Sites Worker and its D1 migrations locally. The authentication
// gateway and ChatGPT tool caller are represented by distinct, fictional principals.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { adamDemoFacts,adamDemoId } from '../src/intake/adam-demo.mjs';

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

const privateActor='local-private-profile-owner', privateEmail='profile-owner@example.test';
const actorHeaders=actor=>({'oai-authenticated-user-id':actor,...(actor===privateActor?{'oai-authenticated-user-email':privateEmail}:{})});
const worker = new Miniflare({ modules:true, compatibilityDate:'2026-05-15',
  compatibilityFlags:['nodejs_compat'],scriptPath:resolve(root,'dist/server/index.js'),d1Databases:['DB'],cf:false,
  bindings:{WARDLIGHT_PROFILE_KEY:'ab'.repeat(32),WARDLIGHT_PERSONAL_OWNER_EMAIL:privateEmail} });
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
    const headers=actorHeaders(actor);
    if (body !== undefined) headers['content-type']='application/json';
    const response = await worker.dispatchFetch(origin+path,{method:body===undefined?'GET':'POST',headers,body:JSON.stringify(body)});
    const data = await response.json();
    assert.equal(response.status,200,path+' '+(data.error || 'unexpected response'));
    return data;
  }

  async function checkSourceMenu(page,{personal=false,privateLink=false}={}) {
    const card=page.locator('main section').filter({has:page.getByRole('heading',{name:'Build your profile',exact:true})});
    const toggle=card.locator('summary').filter({hasText:'Other ways to add information'});
    const choices=toggle.locator('..');
    const chatgpt=card.getByRole('button',{name:/^Use ChatGPT context/});
    await chatgpt.waitFor();
    assert.equal(await choices.evaluate(el=>el.open),false);
    assert.equal(await card.locator('button:visible').count(),1,'ChatGPT should be the sole primary source.');
    assert.equal(await card.locator('a:visible').count(),0);
    await chatgpt.focus();
    await page.keyboard.press('Tab');
    assert(await toggle.evaluate(el=>el===document.activeElement),'The keyboard should move from ChatGPT to the source menu.');
    await page.keyboard.press('Enter');
    for(const source of ['Search chat history','Patient form','Import selected chats','Bring an AI answer']) {
      await choices.getByRole('button',{name:new RegExp('^'+source)}).waitFor();
    }
    assert.equal(await choices.getByRole('button',{name:/^Load fictional profile/}).count(),personal?0:1);
    assert.equal(await choices.getByRole('link',{name:'Open my private profile'}).count(),privateLink?1:0);
    await page.keyboard.press('Tab');
    assert(await choices.evaluate(el=>el.contains(document.activeElement)&&document.activeElement.tagName==='BUTTON'));
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Space');
    assert.equal(await choices.evaluate(el=>el.open),false);
  }

  async function openScenario(name,personal=false) {
    const owner='owner-'+name,patient=personal?privateActor:'patient-'+name,mode=personal?'personal':'demo';
    if(!personal){
      await call(owner,'/api/session');
      const visit=await call(owner,'/api/visits',{});
      await call(patient,'/api/pair',{token:visit.token,verificationCode:visit.verificationCode});
    }
    const context=await browser.newContext({extraHTTPHeaders:actorHeaders(patient)});
    context.setDefaultTimeout(10_000);
    // Use the local gateway identity only for the local worker.
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const errors = [];
    context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
    const original = await context.newPage();
    await original.goto(origin+(personal?'/#my-profile':'/#intake'));
    await checkSourceMenu(original,{personal});
    if(personal){
      await original.getByRole('heading',{name:'My private profile'}).waitFor();
      assert.equal(await original.getByRole('button',{name:/Load fictional profile/}).count(),0);
      assert.equal(await original.getByText('Synthetic chart',{exact:true}).count(),0);
    }
    await original.getByRole('button',{name:/^Use ChatGPT context/i}).click();
    await original.getByText('Ready for one draft',{exact:true}).waitFor();
    const prompt=await original.locator('blockquote').innerText();
    if(personal){
      assert.match(prompt,/school, work, schedule/i);assert.match(prompt,/remembered context/i);
      assert.match(prompt,/my private profile/i);
      assert.equal(await original.getByRole('button',{name:'Review Adam’s demo here'}).count(),0);
    }else{
      assert.match(prompt,/Adam.*fictional visit/i);assert.doesNotMatch(prompt,/remembered context/i);
      await original.getByRole('button',{name:'Review Adam’s demo here'}).waitFor();
    }
    return {owner,patient,context,original,errors,mode,endpoint:'/api/'+(personal?'personal-profile':'profile')};
  }
  async function prepare(scenario,input) {
    const before=(await call(scenario.patient,scenario.endpoint)).version;
    const old=typeof input[0]==='string';
    const args=old?{synthetic:true,statements:input}:input.length?{mode:scenario.mode,facts:input}:{mode:scenario.mode};
    const rpc=await call(scenario.patient,'/mcp',{jsonrpc:'2.0',id:17,method:'tools/call',params:{name:'prepare_visit_review',arguments:args}});
    assert(!rpc.result.isError,rpc.result.content[0].text);
    const result=rpc.result.content.map(c=>c.text??'').join('\n');
    const match=result.match(/\]\((https?:\/\/[^)\s]+)\)/);
    assert(match,'The tool must return a clickable review link.');
    const link=new URL(match[1]);
    assert.equal(link.origin,origin);assert.equal(link.pathname,'/');assert.equal(link.hash,'');
    assert.match(link.searchParams.get('review'),/^[0-9a-f]{64}$/);
    assert.equal(link.searchParams.get('profile'),scenario.mode==='personal'?'personal':null);
    for(const f of input)assert(!result.includes(old?f:f.value),'Tool response exposed draft content.');
    assert.equal((await call(scenario.patient,scenario.endpoint)).version,before);
    return link.href;
  }
  async function saveProfile(page,scenario,input) {
    const values=input.map(f=>typeof f==='string'?f:f.value);
    await page.getByRole('button',{name:'Save profile'}).waitFor();
    assert.equal((await call(scenario.patient,scenario.endpoint)).version,0,'Opening a draft saved it too early.');
    if(scenario.mode==='demo'){
      await page.locator('[data-field="displayName"]').getByText('Adam',{exact:true}).waitFor();
      for(const v of values)assert(!(await page.locator('main').innerText()).includes(v));
      await page.reload();
      await page.getByRole('button',{name:'Save profile'}).waitFor();
      await page.locator('[data-field="school"]').getByText(/Brigham Young/).first().waitFor();
    }else{
      for(const v of values)await page.getByText(v,{exact:true}).first().waitFor();
    }
    await page.getByRole('button',{name:'Save profile'}).click();
    await page.getByText('Profile saved',{exact:true}).waitFor();
    const stored=await call(scenario.patient,scenario.endpoint);
    assert.equal(stored.version,1);
    if(scenario.mode==='demo'){
      assert.equal(stored.fixture,adamDemoId);
      assert.equal(stored.facts.length,adamDemoFacts().length);
      assert(stored.facts.every(f=>f.source==='sample'));
      assert.deepEqual(stored.chartFacts,[]);
      await call(scenario.owner,'/api/role',{role:'clinician'});
      const brief=await call(scenario.owner,'/api/brief?patientId='+encodeURIComponent(stored.id));
      assert.deepEqual(brief.profile.facts,stored.facts);
    }else{
      assert.deepEqual(stored.facts.map(f=>f.value),values);
      assert(stored.facts.every(f=>f.source==='chatgpt'&&!f.evidence));
      assert.deepEqual(stored.facts.map(f=>f.context),input.map(f=>f.context));
      assert.deepEqual(stored.chartFacts,[]);assert.equal(stored.dataKind,'personal');
      const session=await call(scenario.patient,'/api/session');
      assert.equal(session.paired,false);
      assert(page.url().endsWith('#my-profile'));
    }
    assert.deepEqual(scenario.errors,[]);
  }

  const linked = await openScenario('link');
  try {
    const facts=[{field:'sleep',value:'Waking at dawn.',context:'Two or three nights this week.'},
      {field:'communityProblems',value:'Evening buses stop running early.',context:'Reported after a fictional evening shift.'}];
    const link=await prepare(linked,facts),review=await linked.context.newPage();
    await review.goto(link);
    await saveProfile(review,linked,facts);
    assert(!review.url().includes('review='),'The review capability should be removed from the address bar.');
    const used=review.waitForResponse(r=>r.url().endsWith('/api/chatgpt/redeem'));
    await review.goto(link);
    assert.equal((await used).status(),410);
    await review.getByRole('link',{name:'Continue with Adam’s demo'}).click();
    await review.getByText('Adam’s saved profile is ready.').waitFor();
    await review.getByRole('button',{name:/^Use ChatGPT context/}).click();
    await review.getByText('Ready for one draft',{exact:true}).waitFor();
    await review.goto(await prepare(linked,[]));
    await review.getByText('Adam’s saved profile is ready.').waitFor();
    assert.equal((await call(linked.patient,linked.endpoint)).version,1);
    console.log('Passed structured ChatGPT profile, one-click pairing, short link and explicit save through local workerd and D1.');
  } finally {await linked.context.close()}

  const fallback = await openScenario('tab');
  try {
    const statements = ['The fictional patient tried an earlier bedtime.'];
    await fallback.original.getByRole('button',{name:'Open my draft'}).click();
    await fallback.original.getByText(/ChatGPT has not prepared this draft yet/).waitFor();
    await prepare(fallback,statements);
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
    await saveProfile(fallback.original,fallback,statements);
    console.log('Passed actionable recovery from a malformed legacy URL and opening the pending draft in the original patient tab.');
  } finally {await fallback.context.close()}

  const direct=await openScenario('on-site');
  try {
    const page=direct.original,oldNote='A separate demo patient with the same given name.';
    const previous=[{field:'displayName',value:'Adam',source:'patient'},{field:'clinicalNarrative',value:oldNote,source:'patient'}];
    await call(direct.patient,'/api/profile',{expectedVersion:0,facts:previous,contact:'sms'});
    await page.reload();
    await page.getByRole('button',{name:/^Use ChatGPT context/}).click();
    await page.getByRole('button',{name:'Review Adam’s demo here'}).click();
    await page.getByRole('button',{name:'Keep current profile'}).click();
    await page.getByText(oldNote,{exact:true}).waitFor();
    await page.getByRole('button',{name:/^Use ChatGPT context/}).click();
    await page.getByRole('button',{name:'Review Adam’s demo here'}).click();
    await page.getByRole('button',{name:'Preview Adam’s case'}).click();
    await page.reload();
    await page.getByRole('button',{name:'Save profile'}).waitFor();
    assert(!await page.getByText(oldNote,{exact:true}).count());
    assert.equal((await call(direct.patient,direct.endpoint)).version,1);
    await page.getByRole('button',{name:'Save profile'}).click();
    await page.getByText('Profile saved',{exact:true}).waitFor();
    let stored=await call(direct.patient,direct.endpoint);
    assert.equal(stored.fixture,adamDemoId);
    assert.equal(stored.contact,null);
    assert(!stored.facts.some(f=>f.value===oldNote));
    await page.getByRole('button',{name:'Edit School',exact:true}).click();
    await page.getByLabel('School',{exact:true}).fill('');
    await page.getByRole('button',{name:'Save profile'}).click();
    await page.getByText('Profile saved',{exact:true}).waitFor();
    await page.goto(origin+'/?demo=adam#intake');
    await page.getByText('Adam’s saved profile is ready.').waitFor();
    stored=await call(direct.patient,direct.endpoint);
    assert(!stored.facts.some(f=>f.field==='school'));
    assert.equal(await page.getByRole('button',{name:'Save profile'}).count(),0);
    console.log('Passed a no-plugin round trip, protected existing same-name profile, rehydrated unsaved preview and retained an intentional removal.');
  } finally {await direct.context.close()}

  const recoveryActor='judge-without-a-paired-visit';
  const recovery=await browser.newContext({extraHTTPHeaders:actorHeaders(recoveryActor)});
  try {
    const page=await recovery.newPage();
    await page.goto(origin+'/?review='+'1'.repeat(64));
    await page.getByRole('link',{name:'Continue with Adam’s demo'}).click();
    await page.getByRole('button',{name:'Save profile'}).click();
    await page.getByText('Profile saved',{exact:true}).waitFor();
    const record=await call(recoveryActor,'/api/profile');
    await page.getByRole('button',{name:'Open visit brief'}).click();
    await page.getByRole('heading',{name:'Visit brief',exact:true}).waitFor();
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('patientId'),record.id);
    assert.equal(record.fixture,adamDemoId);
    console.log('Passed direct recovery from an unusable review link for a new visitor and opened that visitor’s saved brief.');
  }finally{await recovery.close()}

  const personal=await openScenario('private',true);
  try{
    const facts=[{field:'school',value:'Fictional Evening Academy',context:'Synthetic test entry for owner-only storage.'}];
    const link=await prepare(personal,facts),review=await personal.context.newPage();
    await review.goto(link);
    await saveProfile(review,personal,facts);
    await review.goto(origin+'/#intake');
    await review.getByRole('button',{name:'Open fictional visit'}).click();
    await review.getByRole('heading',{name:'Patient profile',exact:true}).waitFor();
    assert.equal((await call(personal.patient,'/api/profile')).version,0);
    assert(!(await review.locator('main').innerText()).includes(facts[0].value));
    await checkSourceMenu(review,{privateLink:true});
    await review.locator('summary').filter({hasText:'Other ways to add information'}).click();
    await review.getByRole('link',{name:'Open my private profile'}).click();
    await review.getByRole('heading',{name:'My private profile',exact:true}).waitFor();
    await review.getByText(facts[0].value,{exact:true}).waitFor();
    console.log('Passed synthetic owner-only private flow without a paired visit or fictional chart.');
  }finally{await personal.context.close()}
} finally {
  if (browser) await browser.close();
  await worker.dispose();
}
