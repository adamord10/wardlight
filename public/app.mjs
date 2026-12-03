import {h,icon,api,btn,badge,head,cardHead,panel,stat,empty,fmt,pct,copyText,toast,errorText,field,select} from './ui.mjs'
import {intakePage,briefPage} from './visit.mjs'
import {panelPage} from './panels.mjs'
import {wavesPage,inboxPage,signalsPage,surveyPage} from './polls.mjs'
import {openChatGPTDraft,openChatGPTReview} from './chatgpt-review.mjs'

const pages = {
  overview:['Overview','overview','planner'], intake:['Visit intake','intake','patient'], brief:['Visit brief','brief','clinician'],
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
  const sidebar=h('aside',{class:'sidebar','aria-label':'Workspace'},brand(),group('Visit workspace',['intake','brief']),group('Community',['overview','signals','panels','waves']),group('Outreach',['inbox']),
    h('div',{class:'navfoot'},facilitator&&navLink('team',key),facilitator&&navLink('guide',key),h('div',{},h('span',{class:'avatar'},icon('hospital',17)),h('span',{},h('strong',{},'Harbor Hospital'),h('small',{},'Fictional NYC site')))))
  const layout=h('div',{class:'layout'},sidebar)
  const toggle=btn('Menu',()=>layout.classList.toggle('open'),'mobileMenu','menu')
  const top=h('header',{class:'topbar'},h('div',{class:'row'},toggle,h('div',{class:'hospital'},icon('hospital',18),'Harbor Hospital')),
    h('div',{class:'toptools'},h('span',{class:'roletxt'},roleNames[session.role]),badge('Synthetic demo','mint')))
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
    if(session.roles.length===1 && (!pages[key][2] || !session.roles.includes(pages[key][2]))) key=home
    const role=pages[key][2]
    if(role&&session.role!==role){ await api('role',{role}); session={...session,role} }
    const ctx={session,go,refresh:schedule,shared,openPair,showGuide:()=>go('guide')}
    const views={overview:overviewPage,intake:intakePage,brief:briefPage,signals:signalsPage,panels:panelPage,waves:wavesPage,inbox:inboxPage,guide:guidePage,team:teamPage}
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
function guidePage(ctx){return h('div',{class:'stack'},head('Demo guide','A five-minute patient-first demonstration with fictional information.'),
  panel(cardHead('Patient to clinician','About three minutes'),h('ol',{},h('li',{},'Open the fictional visit. Choose Use ChatGPT context on the hosted site and enable one draft. In ChatGPT, invoke Wardlight on your fictional case and open its review link.'),h('li',{},'For a reproducible archive demonstration choose Search chat history, then Search fictional chat history. Watch Wardlight find relevant excerpts across several conversations.'),h('li',{},'Review the source, accept two items, correct a third, and approve visit care. Answer the medication follow-up. Open Visit brief to inspect the patient’s correction alongside the chart.')),btn('Open visit intake',()=>ctx.go('intake'),'primary')),
  panel(cardHead('Planner to outreach','About two minutes with a prepared wave'),h('ol',{},h('li',{},'Open Panel builder. Preview 250 seats across the city and freeze the draw.'),h('li',{},'Switch to the economic preset and compare its frame. Open a community signal to draft a poll.'),h('li',{},'For the live walkthrough, prepare a wave and a recorded phone reply before presenting. Show its invited and respondent distributions.'),h('li',{},'For a full run, save a draft, release and dispatch it from Delivery inbox, and submit one private-link reply and one phone reply.')),btn('Open panel builder',()=>ctx.go('panels'))),
  panel(cardHead('Where the findings come from'),h('p',{},'Inside ChatGPT, the model can send relevant fictional context to the Wardlight tool when you ask. Review these items as assistant-authored statements. Archive search runs locally and preserves the original speaker, quote and message locator.')))}
async function boot(){
  const params=new URLSearchParams(location.search)
  if(params.has('review') || params.get('handoff')==='1'){
    const fragment=location.hash.slice(1)
    history.replaceState(null,'','/#intake')
    try{
      session=await api('session')
      if(!session.chatgptHandoff || !session.paired || session.role!=='patient') throw new Error('Open the visit as the same paired patient and request a fresh review link.')
      shared.chatgptDraft=params.has('review')?await openChatGPTReview(params.get('review')):await openChatGPTDraft(fragment)
      window.addEventListener('hashchange',schedule)
      schedule()
    }catch(err){
      app.replaceChildren(h('main',{id:'main',class:'standalone'},brand(),panel(head('ChatGPT draft unavailable',errorText(err)),
        h('p',{},'If you still have the original Wardlight tab open, choose Open my draft there. You can also enable a fresh draft for this visit.'),
        h('div',{class:'actions'},h('a',{href:'/?draft-setup=1#intake',class:'btn primary'},'Return to ChatGPT setup'),h('a',{href:'/',class:'btn secondary'},'Return to intake')))))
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
  if(params.get('draft-setup')==='1'){shared.recoverChatGPT=true;history.replaceState(null,'','/#intake')}
  window.addEventListener('hashchange',schedule)
  schedule()
}
boot().catch(err=>app.replaceChildren(h('main',{class:'standalone'},brand(),empty('Could not open this workspace',errorText(err)),btn('Retry',()=>location.reload()))))

