import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {createDemoServer} from '../src/server/main.mjs';

async function launchBrowser() {
  if (process.env.BROWSER_PATH) return chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
  for (const channel of ['chrome','msedge',undefined]) {
    try { return await chromium.launch({channel,headless:true}); } catch { /* try the next installed browser */ }
  }
  throw new Error('Install Chrome or Edge, or set BROWSER_PATH to a Chromium executable.');
}

async function json(context,origin,path,body) {
  const url=origin+'/api/'+path;
  const res=body===undefined ? await context.request.get(url) : await context.request.post(url,{data:body});
  const data=await res.json();
  assert.equal(res.ok(),true,path+' · '+(data.error ?? res.status()));
  return data;
}

async function enterPatient(browser,owner,origin,name,facts,grants) {
  const device=await browser.newContext();
  try {
    const visit=await json(owner,origin,'visits',{});
    await json(device,origin,'pair',{token:visit.token,verificationCode:visit.verificationCode});
    const before=await json(device,origin,'profile');
    await json(device,origin,'profile',{
      expectedVersion:before.version,grants,
      facts:[{field:'displayName',value:name,source:'patient'},...facts],
    });
  } finally {await device.close();}
}

const browser=await launchBrowser();
const server=createDemoServer({file:':memory:',databaseUrl:null,publicOrigin:null});
let page;
const errors=[];
try {
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const owner=await browser.newContext({viewport:{width:1360,height:840}});
  page=await owner.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.on('requestfailed',request=>errors.push(request.method()+' '+new URL(request.url()).pathname+' '+request.failure().errorText));
  page.setDefaultTimeout(10000);
  await json(owner,origin,'session');
  const grants={care:true,research:true};
  const issue='The fictional pharmacy closes before the evening shift.';
  await enterPatient(browser,owner,origin,'Fictional Rowan',[
    {field:'age',value:31,source:'patient'},
    {field:'healthTags',value:['sleep'],source:'patient',context:{timing:'After overnight shifts'}},
    {field:'communityProblems',value:issue,source:'patient',context:{period:'Last month'}},
  ],grants);
  await enterPatient(browser,owner,origin,'Fictional Robin',[{field:'age',value:46,source:'patient'}],grants);
  await enterPatient(browser,owner,origin,'Fictional Casey',[],grants);
  await enterPatient(browser,owner,origin,'Fictional Quinn',[{field:'age',value:38,source:'patient'}],{care:true,research:false});

  await page.goto(origin+'/#patients');
  await page.getByLabel('Patient source',{exact:true}).selectOption('entered');
  await page.getByRole('button',{name:'Open Fictional Rowan',exact:true}).click();
  await page.getByRole('heading',{name:'Fictional Rowan',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Chart evidence',exact:true}).waitFor();
  assert.match(await page.locator('.directory-detail').innerText(),/After overnight shifts/);
  assert.match(await page.locator('.directory-detail').innerText(),/Patient entry/);
  assert.ok((await page.locator('.directory-detail').innerText()).includes(issue));
  await page.locator('.patient-unknowns').first().locator('summary').click();
  await page.getByText('Self-identified race',{exact:true}).first().waitFor();
  assert.ok(await page.locator('.directory-detail').getByText('Synthetic chart',{exact:true}).count()>0);

  await page.getByLabel('Patient source',{exact:true}).selectOption('seeded');
  await page.getByText('1–12 of 1,600 patients',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Next',exact:true}).click();
  await page.getByText('13–24 of 1,600 patients',{exact:true}).waitFor();
  await page.getByLabel('Search by patient, ID or tag').fill('syn-00042');
  await page.getByText('1 patient',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Open Sample patient 00042',exact:true}).click();
  await page.getByRole('button',{name:'Back to patient list',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Back to patient list',exact:true}).click();

  await page.setViewportSize({width:1360,height:840});
  await page.getByRole('link',{name:'Panel builder',exact:true}).click();
  await page.getByRole('heading',{name:'Panel builder',exact:true}).waitFor();
  const panelEditor=page.locator('section.card').filter({has:page.getByRole('heading',{name:'Configure the panel',exact:true})});
  const panelSource=panelEditor.getByLabel('Patient source',{exact:true});
  await panelSource.selectOption('entered');
  await page.getByRole('button',{name:'Freeze panel',exact:true}).waitFor();
  assert.equal(await panelSource.inputValue(),'entered');
  assert.equal(await panelEditor.getByLabel('Panel size',{exact:true}).inputValue(),'2');
  assert.equal(await page.getByLabel('Require a verified recontact channel').isChecked(),false);
  assert.equal(await page.getByLabel('Balance field',{exact:true}).count(),0);
  await page.getByLabel('Name this panel').fill('Submitted adult cohort');
  await page.getByRole('button',{name:'Freeze panel',exact:true}).click();
  await page.getByText('Membership frozen',{exact:true}).waitFor();
  await panelSource.selectOption('seeded');
  await page.getByRole('button',{name:'Freeze panel',exact:true}).waitFor();
  const saved=(await json(owner,origin,'panels')).panels.find(item=>item.name==='Submitted adult cohort');
  assert.equal(saved.size,2); assert.equal(saved.summary.spec.source,'entered');
  assert.deepEqual(errors,[]);
  console.log('Passed entered profile evidence, unknowns, seeded pagination/search, mobile detail, and a two-adult entered-only frozen panel.');
} catch(error) {
  if(page) console.error({errors,page:await page.locator('body').innerText().catch(()=>'(closed)')});
  throw error;
} finally {
  await browser.close();
  if(server.listening) await new Promise(resolve=>server.close(resolve));
}
