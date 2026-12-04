import {h,icon,api,btn,badge,head,cardHead,panel,stat,empty,fmt,pct,copyText,toast,errorText,field,select} from './ui.mjs'
import {intakePage,briefPage} from './visit.mjs'
import {panelPage} from './panels.mjs'
import {patientsPage} from './patients.mjs'
import {wavesPage,inboxPage,signalsPage,surveyPage} from './polls.mjs'
import {openChatGPTDraft,openChatGPTReview} from './chatgpt-review.mjs'
import {profileSections} from './profile-form.mjs'
import {profileFields} from '/src/intake/profile.mjs'
import {adamDemoFacts} from '/src/intake/adam-demo.mjs'

const pages = {
  overview:['Overview','overview','planner'], intake:['Visit intake','intake','patient'], brief:['Visit brief','brief','clinician'], patients:['Patient directory','group','clinician'], 'my-profile':['My private profile','intake',null],
  signals:['Community signals','signals','planner'], panels:['Panel builder','panel','planner'], waves:['Poll waves','waves','planner'],
  inbox:['Delivery inbox','inbox','outreach'], guide:['Demo guide','help',null], team:['Team access','group',null]
}
const app=document.querySelector('#app')
let session, serial=Promise.resolve(), generation=0, shared={draftQuestion:''}
const brand=()=>h('div',{class:'brand'},h('img',{src:'/mark.svg',alt:''}),'Wardlight')
const title=key=>pages[key][0]
function navLink(key,active){return h('a',{href:'#'+key,class:'navlink '+(key===active?'active':''),'aria-current':key===active?'page':null},icon(pages[key][1],18),title(key))}
function navGroup(name,keys,active){return h('div',{class:'navgroup'},h('p',{},name),keys.map(k=>navLink(k,active)))}
const roleNames={planner:'Community planner',patient:'Patient',outreach:'Outreach coordinator',clinician:'Clinician',admin:'Administrator'}
function shell(key,body){
  const facilitator=session.roles.length>1
  const group=(name,keys)=>{const allowed=keys.filter(k=>session.roles.includes(pages[k][2]));return allowed.length?navGroup(name,allowed,key):null}
  const sidebar=h('aside',{class:'sidebar','aria-label':'Workspace'},brand(),group('Visit workspace',['intake','patients','brief']),session.personalProfile&&navGroup('Personal',['my-profile'],key),group('Community',['overview','signals','panels','waves']),group('Outreach',['inbox']),
    h('div',{class:'navfoot'},facilitator&&navLink('team',key),facilitator&&navLink('guide',key),h('div',{},h('span',{class:'avatar'},icon('hospital',17)),h('span',{},h('strong',{},'Harbor Hospital'),h('small',{},'Fictional NYC site')))))
  const layout=h('div',{class:'layout'},sidebar)
  const toggle=btn('Menu',()=>layout.classList.toggle('open'),'mobileMenu','menu')
  const top=h('header',{class:'topbar'},h('div',{class:'row'},toggle,h('div',{class:'hospital'},icon('hospital',18),'Harbor Hospital')),
    h('div',{class:'toptools'},h('span',{class:'roletxt'},roleNames[session.role]),badge(key==='my-profile'?'Private profile':'Synthetic demo','mint')))
  layout.append(h('div',{class:'content'},top,h('main',{id:'main',class:'workspace',tabindex:'-1'},body)))
  app.replaceChildren(layout)
}
function cleanKey(){return location.hash.slice(1).split('?')[0]||'intake'}
const go=key=>{if(location.hash==='#'+key) schedule(); else location.hash=key}
function schedule(){
  const turn=++generation
  serial=serial.catch(()=>{}).then(async()=>{
    if(turn!==generation) return
    let key=cleanKey()
    const home={patient:'intake',planner:'overview',clinician:'brief',outreach:'inbox',admin:'guide'}[session.role]||'intake'
    if(!Object.hasOwn(pages,key)) key=home
    if(key==='my-profile' && !session.personalProfile) key=home
    if(key!=='my-profile' && session.roles.length===1 && (!pages[key][2] || !session.roles.includes(pages[key][2]))) key=home
    const role=pages[key][2]
    if(role&&session.role!==role){ await api('role',{role}); session={...session,role} }
    const ctx={profileMode:key==='my-profile'?'personal':'demo',session,go,refresh:schedule,shared,openPair,showGuide:()=>go('guide')}
    const views={'my-profile':intakePage,overview:overviewPage,intake:intakePage,patients:patientsPage,brief:briefPage,signals:signalsPage,panels:panelPage,waves:wavesPage,inbox:inboxPage,guide:guidePage,team:teamPage}
    const content=await views[key](ctx)
    if(turn!==generation) return
    shell(key,content); document.title='Wardlight · '+title(key); window.scrollTo(0,0)
  }).catch(err=>{shell('guide',h('div',{class:'stack'},head('Workspace unavailable',errorText(err)),btn('Try again',schedule)))})
}
function waveArt(){
  const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg')
  svg.setAttribute('viewBox','0 0 460 200');svg.setAttribute('class','waveart');svg.setAttribute('aria-hidden','true')
  for(let i=0;i<21;i++){
    const path=document.createElementNS(ns,'path'),start=65+i*5
    path.setAttribute('d','M-5 '+start+' C90 '+(start+65)+' 117 '+(start-95)+' 210 '+(start-37)+' S 308 '+(start+115)+' 470 '+(start-72))
    path.setAttribute('fill','none');path.setAttribute('stroke','#90dbc1');path.setAttribute('stroke-width','1');svg.append(path)
  }return svg
}
async function overviewPage(ctx){
  const data=await api('overview'), areas=data.areas||[], max=Math.max(1,...areas.map(a=>a.count))
  const hero=h('section',{class:'hero'},waveArt(),h('div',{},h('h2',{},'A visit starts with the patient.'),h('p',{},'Pair a phone to the fictional visit, review a conversation, and see what reaches the clinical brief.'),
    h('div',{class:'actions tight'},btn('Open visit intake',()=>ctx.go('intake'),'light','intake'),btn('Pair a phone',ctx.openPair,'secondary','qr'))))
  return h('div',{class:'stack'},head('Community overview','Participation and outreach across the New York City demo frame.'),
    h('div',{class:'stats'},stat('Recruitment frame',data.population,'Fictional adults','group'),stat('Research consent',data.consented,'Granted for panel use','check'),
      stat('Contactable',data.contactable,'With a permitted channel','message'),stat('Frozen panels',data.panels,'Saved membership draws','panel')),hero,
    h('div',{class:'columns'},panel(cardHead('Reachable participants by borough','Research-authorized people with a contact channel',icon('pin',19)),
      h('div',{class:'chartlist'},areas.map(a=>h('div',{class:'barline'},a.label,h('div',{class:'bartrack'},h('div',{class:'barfill',style:{width:(100*a.count/max)+'%'}})),h('strong',{},fmt(a.count))))),
      h('p',{class:'source'},'Source: synthetic recruitment frame. Open the panel builder to compare a draw with the Census benchmark.')),
      panel(cardHead('Community signals','Volunteered concerns',icon('signals',19)),(data.signals||[]).slice(0,2).map(s=>h('div',{class:'item'},h('h3',{},s.theme),h('p',{},fmt(s.contributors)+' contributors · '+s.area))),
      btn('Explore community signals',()=>ctx.go('signals'),'quiet'))))
}
function modal(title,body){
  const d=h('dialog',{class:'dialog'},h('div',{class:'section-actions'},h('h2',{},title),btn('Close',()=>d.close(),'quiet')),h('div',{class:'stack'},body))
  d.addEventListener('close',()=>d.remove(),{once:true});document.body.append(d);d.showModal();return d
}
async function openPair(){
  const invite=await api('visits',{}), url=new URL(invite.url,location.origin).href
  const qr=h('div',{class:'qrbox','aria-label':'Scan to open this fictional visit'})
  if(window.qrcode){ const code=window.qrcode(0,'M');code.addData(url);code.make();qr.innerHTML=code.createSvgTag({cellSize:4,margin:16,scalable:true}) }
  const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname)
  modal('Pair a patient device',[qr,h('p',{},'Use the one-time visit link and enter the demo check-in code ',h('strong',{},invite.verificationCode),'.'),
    local&&h('p',{class:'help'},'This link points to this computer. To scan from a phone, open the hosted HTTPS site or your laptop’s reachable LAN address first.'),
    h('div',{class:'actions'},btn('Copy visit link',()=>copyText(url)),h('a',{class:'btn',href:url,target:'_blank',rel:'noopener'},'Open patient link'))])
}
function teamPage(){const roles=select([['clinician','Clinician · assigned visit brief'],['planner','Community planner · aggregates and panels'],['outreach','Outreach coordinator · delivery and calls']],'clinician')
  const invitation=h('div',{'aria-live':'polite'})
  return h('div',{class:'stack'},head('Team access','Invite another person into the same fictional case with a single assigned role.'),
    panel(cardHead('Create a one-time team link','The recipient also needs access to the hosted site. Share this link privately with the intended teammate.'),field('Assigned role',roles),
      h('div',{class:'actions'},btn('Create role invitation',async()=>{const result=await api('team/invites',{role:roles.value});const url=new URL(result.url,location.origin).href
        invitation.replaceChildren(h('div',{class:'receipt'},h('h3',{},'Invitation ready'),h('p',{},roleNames[result.role]+' · Expires '+new Date(result.expiresAt).toLocaleTimeString()),h('div',{class:'actions'},btn('Copy invitation link',()=>copyText(url))),h('small',{class:'mono'},url)))
      },'primary','plus')),invitation),
    panel(cardHead('Patient device','Patients join through a separate visit link and check-in code.'),btn('Pair a phone',openPair,'secondary','qr')))}
function guidePage(ctx){return h('div',{class:'stack'},head('Demo guide','A five-minute pre-visit intake with a fictional patient.'),
  panel(cardHead('From intake to clinician brief'),h('ol',{},h('li',{},'Open Visit intake and start the fictional visit.'),h('li',{},ctx.session.chatgptHandoff?'Choose Use ChatGPT context. Run Wardlight in ChatGPT or choose Review Adam’s demo here.':'Choose Open Adam’s demo to review the scripted case.'),h('li',{},'Review the details and choose Save profile. Open the visit brief and expand the injury details to read Adam’s account of the boot and rehab.')),btn('Open visit intake',()=>ctx.go('intake'),'primary')),
  panel(cardHead('Find the patient and build a panel'),h('p',{},'In Patient directory, choose Entered intakes for saved profiles in this workspace. Seeded examples shows the fictional population. In Panel builder, choose Entered intakes to draw from the people who completed intake here.'),h('div',{class:'actions'},btn('Patient directory',()=>ctx.go('patients')),btn('Panel builder',()=>ctx.go('panels')))))}
async function boot(){
  const params=new URLSearchParams(location.search)
  if(params.has('review') || params.get('handoff')==='1'){
    const fragment=location.hash.slice(1)
    const personal=params.get('profile')==='personal'
    history.replaceState(null,'',personal?'/#my-profile':'/#intake')
    try{
      session=await api('session')
      if(!session.chatgptHandoff || (personal ? !session.personalProfile : !session.paired || session.role!=='patient')) throw new Error('Open the visit as the same paired patient and request a fresh review link.')
      shared.chatgptDraft=params.has('review')?await openChatGPTReview(params.get('review'),personal?'personal':'demo'):await openChatGPTDraft(fragment)
      window.addEventListener('hashchange',schedule)
      schedule()
    }catch(err){
      app.replaceChildren(h('main',{id:'main',class:'standalone'},brand(),panel(head('ChatGPT draft unavailable',errorText(err)),
        h('p',{},personal?'Return to your private profile to check for saved details or request a fresh draft.':'You can open Adam’s scripted profile in your own demo visit or request a fresh link in ChatGPT.'),
        h('div',{class:'actions'},
          !personal&&h('a',{href:'/?demo=adam#intake',class:'btn primary'},'Continue with Adam’s demo'),
          h('a',{href:personal?'/?draft-setup=1#my-profile':'/?draft-setup=1#intake',class:personal?'btn primary':'btn secondary'},'Return to ChatGPT setup'),
          h('a',{href:personal?'/#my-profile':'/#intake',class:'btn secondary'},personal?'Open my private profile':'Return to intake')))))
    }
    return
  }
  if(params.has('join')){
    const result=h('p',{role:'status',class:'help'})
    app.replaceChildren(h('main',{id:'main',class:'standalone'},brand(),panel(head('Join the pilot team','Accept this one-time invitation to work on the same fictional case as your teammate.'),btn('Accept role invitation',async()=>{try{await api('session');await api('team/accept',{token:params.get('join')});history.replaceState(null,'','/');await boot()}catch(e){result.textContent=errorText(e)}},'primary'),result)))
    return
  }
  if(params.has('survey')){
    try{app.replaceChildren(h('main',{id:'main',class:'standalone'},brand(),await surveyPage(params.get('survey'))))}catch(err){app.replaceChildren(h('main',{class:'standalone'},brand(),empty('Survey unavailable',errorText(err))))}return
  }
  if(params.has('pair')){
    const code=h('input',{inputmode:'numeric',autocomplete:'off',maxlength:'8',required:true})
    const feedback=h('p',{class:'help',role:'status'})
    const confirm=btn('Verify visit',async()=>{try{await api('pair',{token:params.get('pair'),verificationCode:code.value});history.replaceState(null,'','/#intake');await boot()}catch(e){feedback.textContent=errorText(e)}},'primary')
    app.replaceChildren(h('main',{id:'main',class:'standalone'},brand(),panel(head('Pair your visit','Harbor Hospital · Fictional patient check-in'),field('Check-in code',code,'Your demo facilitator has the code.'),h('div',{class:'actions'},confirm),feedback)));return
  }
  session=await api('session')
  if(params.get('demo')==='adam'){
    if(!session.roles.includes('patient')){
      const sample={catalog:profileFields,facts:adamDemoFacts(),chartFacts:[]}
      app.replaceChildren(h('main',{id:'main',class:'workspace stack'},brand(),
        head('Adam’s fictional profile','Read-only demo for your '+(roleNames[session.role]??'staff').toLowerCase()+' role.',
          h('a',{href:'/',class:'btn secondary'},'Return to workspace')),
        h('div',{class:'profile-sections'},profileSections(sample))))
      return
    }
    shared.openAdamDemo=true
    history.replaceState(null,'','/#intake')
  }
  if(params.get('profile')==='personal' && session.personalProfile) history.replaceState(null,'','/#my-profile')
  if(params.get('draft-setup')==='1'){shared.recoverChatGPT=true;history.replaceState(null,'',location.hash==='#my-profile'&&session.personalProfile?'/#my-profile':'/#intake')}
  window.addEventListener('hashchange',schedule)
  schedule()
}
boot().catch(err=>app.replaceChildren(h('main',{class:'standalone'},brand(),empty('Could not open this workspace',errorText(err)),btn('Retry',()=>location.reload()))))

