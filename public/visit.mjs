import {api,badge,btn,cardHead,copyText,empty,errorText,field,h,head,icon,panel,select} from './ui.mjs'
import {conversationPassages,pastePassages,readChatGPTFile} from '/src/intake/index.mjs'
import {extractProfileFacts} from '/src/intake/profile-search.mjs'
import {openChatGPTReview} from './chatgpt-review.mjs'
import {availableFacts,mergeProfileFacts,profileEditor,profileSections,sourceName} from './profile-form.mjs'

const option=(name,detail,symbol,fn)=>h('button',{class:'choice',type:'button',onclick:fn},icon(symbol),
  h('span',{},h('strong',{},name),h('small',{},detail)))
const privateLink=()=>h('a',{href:'#my-profile',class:'btn secondary'},'Open my private profile')
const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
const localScope={tenantId:'private-local',personId:'self',encounterId:'private-profile'}
const legacyFacts=statements=>statements.map(value=>({field:'clinicalNarrative',value,source:'chatgpt',
  context:'Assistant-authored summary from context available to ChatGPT.'}))

export async function intakePage(ctx){
  const current=await api('session'),personal=ctx.profileMode==='personal',mode=personal?'personal':'demo'
  if(personal&&!current.personalProfile) throw new Error('Sign in with the account that owns this profile.')
  if(!personal&&!current.paired){
    const join=btn('Open fictional visit',async()=>{
      const v=await api('visits',{});await api('pair',{token:v.token,verificationCode:v.verificationCode});ctx.refresh()
    },'primary','intake')
    return h('div',{class:'stack'},head('Visit intake','Patient workspace · Harbor Hospital'),
      h('section',{class:'casehero'},h('div',{class:'casecopy'},h('p',{class:'eyebrow'},'Patient check-in'),
        h('h2',{},'Build a patient profile.'),h('p',{},'Start with a fictional patient. Bring in the details of their daily life, health history and community, then fill any gaps.'),
        h('div',{class:'actions'},join,btn('Pair a phone',ctx.openPair,'secondary','qr'),current.personalProfile&&privateLink())),
        h('div',{class:'casefile'},h('div',{class:'section-actions'},icon('brief',26),badge('Fictional visit','mint')),
          h('h3',{},'Ambulatory care'),h('p',{},'Harbor Hospital · New York City'))))
  }
  const endpoint=personal?'personal-profile':'profile'
  let saved=await api(endpoint)
  const scope=personal?localScope:current.scope
  const root=h('div',{class:'stack'}),permitKey=['wardlight','chatgpt',mode,saved.id,scope?.encounterId].join(':')
  const permits=ctx.shared.profilePermits??={}
  let facts=saved.facts,dirty=false,message='',missingOnly=false,lastBody='',requestKey=key()
  const view=()=>({...saved,facts,chartFacts:personal?[]:saved.chartFacts})
  const title=personal?'My private profile':'Patient profile'
  const subtitle=personal?'Only you can open this profile. Your demo team sees fictional records.':'Fictional patient · Harbor Hospital'
  function mount(...parts){root.replaceChildren(head(title,subtitle),...parts);if(root.isConnected)root.scrollIntoView({block:'start'})}
  function rememberPermit(permit){
    if(permit) permits[permitKey]=permit
    else delete permits[permitKey]
    try{
      if(permit) sessionStorage.setItem(permitKey,JSON.stringify(permit))
      else sessionStorage.removeItem(permitKey)
    }catch{/* The open tab can retain its permit without browser storage. */}
  }
  function getPermit(){
    let permit=permits[permitKey]
    if(!permit){try{permit=JSON.parse(sessionStorage.getItem(permitKey))}catch{/* Storage is optional. */}}
    if(permit&&/^[0-9a-f]{64}$/.test(permit.resumeCode)&&Date.parse(permit.expiresAt)>Date.now())return permit
    rememberPermit(null);return null
  }
  async function save(next,contact){
    const payload={expectedVersion:saved.version,facts:next,...(!personal&&contact!==undefined?{contact}:{})}
    const compare=JSON.stringify(payload)
    if(compare!==lastBody){lastBody=compare;requestKey=key()}
    try{saved=await api(endpoint,{...payload,idempotencyKey:requestKey})}
    catch(e){
      if(e.status===409)throw new Error('This profile changed in another tab. Reopen the profile to see the latest version before saving.')
      throw e
    }
    facts=saved.facts;dirty=false;message='Profile saved';start()
  }
  function editor(defs,withContact=false){
    mount(profileEditor(view(),defs,{back:start,save,includeContact:withContact&&!personal,personal}))
  }
  function stage(incoming,description){
    const known=new Set(saved.catalog.map(f=>f.id)),matches=incoming.filter(f=>known.has(f.field))
    const next=mergeProfileFacts(facts,matches)
    const count=next.length-facts.length
    facts=next;dirty=dirty||count>0;missingOnly=false
    let result='No matching profile facts were found.'
    if(count>0) result=count+' new '+(count===1?'fact is':'facts are')+' ready. Save profile to keep your changes.'
    else if(matches.length) result=dirty&&mergeProfileFacts(saved.facts,matches).length>saved.facts.length
      ? 'These facts are already in your draft. Save profile to keep your changes.'
      : 'Everything found is already in the saved profile.'
    message=description+' '+result
    start()
  }
  function receiveDraft(draft){
    const draftMode=Array.isArray(draft)?'demo':(draft?.mode??'demo')
    if(draftMode!==mode)throw new Error('This ChatGPT draft belongs to a different profile. Open its original Wardlight link.')
    const entries=Array.isArray(draft)?legacyFacts(draft):draft?.facts?.map(({field,value,context})=>({field,value,context,source:'chatgpt'}))
    if(!entries?.length)throw new Error('This draft has no supported profile facts.')
    rememberPermit(null)
    stage(entries,'ChatGPT prepared these details from the context available to it.')
  }
  function start(){
    const profile=view(),gaps=saved.catalog.filter(d=>!availableFacts(profile,d.id).length)
    const description=personal?'Use your own stated details. Bring in information from ChatGPT, an export, or the patient form.':
      saved.grants?.care===false?'Use fictional information. Your earlier choice to limit care sharing still applies.':
      'Use fictional information. Saved fields are available to your demo care team.'
    mount(panel(cardHead('Build your profile',description),
      h('div',{class:'profile-sources'},
        current.chatgptHandoff&&option('Use ChatGPT context','Prepare a draft in your connected ChatGPT account.','message',()=>useChatGPT()),
        option('Search chat history','Find stated details in a ChatGPT export on this device.','brief',()=>archive()),
        option('Patient form','Enter or update details directly.','intake',()=>editor(saved.catalog,true)),
        !personal&&option('Load fictional profile','Try an example assembled from fictional conversations.','group',()=>archive(true))),
      h('details',{class:'source-options'},h('summary',{},'Other ways to add information'),h('div',{class:'profile-sources'},
        option('Import selected chats','Choose one conversation and branch from an export.','brief',()=>selectedThread()),
        option('Bring an AI answer','Paste a summary, original messages, or your own words.','message',()=>pasteText()))),
      !personal&&current.personalProfile&&h('div',{class:'actions'},privateLink())),
      message&&h('div',{class:'receipt',role:'status'},h('strong',{},message),dirty&&h('div',{class:'actions tight'},
        btn('Save profile',()=>save(facts),'primary','check'),btn('Discard draft',()=>{facts=saved.facts;dirty=false;message='Draft discarded';start()}))),
      h('div',{class:'section-actions profile-toolbar'},h('div',{},h('h2',{},missingOnly?'Missing details':'Profile details'),
        h('p',{class:'help'},(saved.catalog.length-gaps.length)+' of '+saved.catalog.length+' fields available'),
        !personal&&(dirty||saved.version>0)&&h('p',{class:'help',role:'status'},dirty?h('strong',{},'Unsaved changes. Choose Save profile to keep them.'):
          [h('strong',{},'✓ Saved to Harbor Hospital'),saved.updatedAt?' · '+new Date(saved.updatedAt).toLocaleString():'',
            saved.grants?.care?' · listed in Patient directory':' · care sharing is off'])),
        h('div',{class:'actions tight'},btn(missingOnly?'Show all fields':'Show missing fields',()=>{missingOnly=!missingOnly;start()}),
          !personal&&saved.version>0&&current.roles.includes('clinician')&&btn('Open visit brief',()=>ctx.go('brief'),'secondary','brief'))),
      h('div',{class:'profile-sections'},profileSections(profile,{onEdit:editor,missingOnly})))
  }
  function useChatGPT(recover=false){
    const ready=h('div',{class:'stack'}),controls=h('div',{class:'actions'}),status=h('p',{role:'status',class:'help'})
    const fresh=()=>btn('Enable a fresh draft',()=>authorize(true))
    async function authorize(replace){
      controls.replaceChildren();status.textContent='Preparing your ChatGPT connection…'
      try{
        const permit=await api('chatgpt/permit',{version:2,...(personal?{mode}:{}),replace})
        rememberPermit(permit);showReady(permit)
      }catch(e){status.textContent=errorText(e);controls.replaceChildren(fresh())}
    }
    function showReady(permit){
      const prompt='@Wardlight Prepare '+(personal?'my private profile using my own stated information':'a demo profile using only our fictional patient case')+
        '. Check the conversation and any remembered context available to you. Include stated details about school, work, schedule, neighborhood and address, self-described race or ethnicity, finances, family, living arrangements and community involvement. '+
        'Include allergies, medications, purchases, sleep, food, gut concerns and other health questions, with timing, frequency, actions and outcomes when available. Distinguish questions from reported conditions. '+
        'Include access barriers and community observations. Keep unknown fields empty and preserve uncertainty.'
      status.textContent=''
      ready.replaceChildren(h('div',{class:'receipt'},h('strong',{},'Ready for one draft'),
        h('p',{},'Open the same ChatGPT account, choose Wardlight and send the request below. Then follow the link it returns or open the draft here.'),
        h('blockquote',{},prompt),h('small',{},'Connection expires at '+new Date(permit.expiresAt).toLocaleTimeString()+'.')),
        h('div',{class:'actions tight'},h('a',{class:'btn secondary',href:'https://chatgpt.com/',target:'_blank',rel:'noopener noreferrer'},'Open ChatGPT'),
          btn('Open my draft',async()=>{
            try{receiveDraft(await openChatGPTReview(permit.resumeCode,mode))}
            catch(e){status.textContent=errorText(e);if(e.status===410){rememberPermit(null);ready.replaceChildren()}}
          },'primary','brief'),btn('Copy request',()=>copyText(prompt))))
      controls.replaceChildren(fresh())
    }
    mount(panel(cardHead('Use ChatGPT context',personal?'Choose what belongs in your private profile.':'Use a fictional case in your own ChatGPT account.'),
      ready,status,controls,h('details',{class:'source-options'},h('summary',{},'If Wardlight is missing in ChatGPT'),
        h('p',{},'Open Plugins in the same account, find Wardlight in your personal plugins and connect it. You can also import an export or enter details here.')),
      h('div',{class:'actions'},btn('Back to profile',start,'quiet'))))
    const prior=getPermit()
    if(prior)showReady(prior)
    else if(recover)controls.replaceChildren(fresh())
    else void authorize(false)
  }
  function archive(sample=false){
    const status=h('p',{role:'status',class:'help'});let worker
    function stop(){worker?.terminate();worker=null;window.removeEventListener('hashchange',stop)}
    function scan(file){
      stop();status.textContent='Reading conversations on this device…'
      try{worker=new Worker('/history-worker.mjs',{type:'module'})}
      catch{status.textContent='This browser could not start local search. Try a current browser or the patient form.';return}
      window.addEventListener('hashchange',stop,{once:true})
      const active=worker
      worker.onmessage=({data})=>{
        if(active!==worker)return
        stop()
        if(!status.isConnected)return
        if(data.error){status.textContent=data.error;return}
        const {facts:found,coverage}=data.result,conversations=coverage?.conversations
        stage(found,(sample?'Fictional chat archive.':'Selected chat archive.')+(Number.isInteger(conversations)?' '+conversations+' conversations searched.':'')+
          (coverage?.skipped?' '+coverage.skipped+' skipped because a supported active branch could not be read.':''))
      }
      worker.onerror=()=>{if(active!==worker)return;stop();status.textContent='The archive could not be read. Try a conversation JSON or select a single thread.'}
      worker.postMessage({action:'profile',scope,...(file?{file}:{})})
    }
    const file=h('input',{type:'file',accept:'.json,.zip',onchange:()=>{if(file.files[0])scan(file.files[0])}})
    mount(panel(cardHead(sample?'Load fictional profile':'Search chat history','Wardlight reads supported conversations on this device and looks for details the speaker stated.'),
      !sample&&field('Choose a ChatGPT export',file,(personal?'Choose your ZIP or conversations JSON.':'Choose a fictional ZIP or conversations JSON for the shared demo.')+
        ' You can edit the resulting fields before saving.'),
      status,h('div',{class:'actions'},btn('Back to profile',()=>{stop();start()},'quiet'))))
    if(sample&&!personal)scan()
  }
  function selectedThread(){
    const choices=h('div',{class:'stack'}),status=h('p',{class:'help',role:'status'})
    let selection=0
    const file=h('input',{type:'file',accept:'.json,.zip',onchange:async()=>{
      const active=++selection
      choices.replaceChildren();status.textContent='';if(!file.files[0])return;status.textContent='Reading conversations on this device…'
      try{
        const threads=await readChatGPTFile(file.files[0]);let thread=threads[0],branch
        if(active!==selection)return
        if(!thread)throw new Error('No supported conversations were found.')
        const branchBox=h('div',{})
        function drawBranch(){
          const options=thread.branches.map(b=>[b.id,b.label]);if(!thread.activeBranchId)options.unshift(['','Choose a branch'])
          branch=select(options,thread.activeBranchId||'');branchBox.replaceChildren(field('Conversation branch',branch))
        }
        const chooser=select(threads.map((t,i)=>[String(i),t.title]),'0',()=>{thread=threads[Number(chooser.value)];drawBranch()})
        drawBranch();status.textContent=threads.length+' conversations available on this device.'
        choices.append(field('Conversation',chooser),branchBox,btn('Use selected thread',()=>{
          if(!branch.value)throw new Error('Choose a conversation branch.')
          stage(extractProfileFacts(conversationPassages(thread,scope,branch.value),'archive'),'Selected conversation.')
        },'primary'))
      }catch(e){if(active===selection)status.textContent=errorText(e)}
    }})
    mount(panel(cardHead('Import selected chats'),field('ChatGPT export ZIP or conversation JSON',file),status,choices,
      h('div',{class:'actions'},btn('Back to profile',start,'quiet'))))
  }
  function pasteText(){
    const kind=select([['summary','AI-authored summary'],['transcript','Original messages with speaker labels'],['self','My own message']],'summary')
    const text=h('textarea',{rows:5,maxlength:24000})
    mount(panel(cardHead('Bring an AI answer'),field('Source of pasted text',kind),field('Selected text',text),
      h('div',{class:'actions'},btn('Add to profile draft',()=>{
        if(!text.value.trim())throw new Error('Enter a summary or message.')
        if(kind.value==='summary'){
          const parts=text.value.trim().split(/\n+/).filter(p=>p.trim())
          if(parts.some(p=>p.length>1000)||parts.length>80)throw new Error('Use up to 80 short paragraphs of 1,000 characters each.')
          stage(legacyFacts(parts),'Pasted AI summary.')
        }else{
          const messages=pastePassages(text.value,scope,{defaultSpeaker:'patient',recognizeSpeakers:kind.value==='transcript'})
          stage(extractProfileFacts(messages,kind.value==='self'?'patient':'archive'),'Selected messages.')
        }
      },'primary'),btn('Back to profile',start,'quiet'))))
  }
  if(ctx.shared.chatgptDraft){
    const draft=ctx.shared.chatgptDraft;delete ctx.shared.chatgptDraft
    try{receiveDraft(draft)}catch(e){message=errorText(e);start()}
  }else if(ctx.shared.recoverChatGPT&&current.chatgptHandoff){
    delete ctx.shared.recoverChatGPT;useChatGPT(true)
  }else start()
  return root
}

export async function briefPage(ctx){
  const b=await api('brief'),findings=b.findings||[],chart=b.chart||[],profile=b.profile
  const discrepancies=[...(b.discrepancies||[]).map(d=>({label:d.label,chart:d.chart,value:d.patient})),...(profile?.conflicts||[])]
  return h('div',{class:'stack'},head('Visit brief','Clinician workspace · Fictional ambulatory encounter',btn('Pair a phone',ctx.openPair,'secondary','qr')),
    !profile&&!chart.length&&!findings.length&&panel(empty('Awaiting patient profile','Pair a patient device to collect their fictional intake.')),
    discrepancies.length>0&&panel(cardHead('Needs reconciliation'),discrepancies.map(d=>h('div',{class:'item'},
      h('h3',{},d.label),h('p',{},'Chart · '+d.chart),h('p',{},'Patient · '+d.value)))),
    profile&&availableFacts(profile,'visitReason').length>0&&panel(cardHead('Reason for visit'),
      ['visitReason','symptomTimeline'].flatMap(id=>availableFacts(profile,id).map(f=>h('div',{class:'item'},h('h3',{},f.value),
        h('small',{},(id==='visitReason'?'Reason for visit':'Symptom timeline')+' · '+sourceName(f.source)))))),
    profile&&[panel(cardHead(profile.label||'Patient profile','Saved patient profile')),h('div',{class:'profile-sections'},profileSections(profile))],
    findings.length>0&&panel(cardHead('Patient-reviewed findings'),findings.map(f=>h('div',{class:'item'},h('h3',{},f.label),h('p',{},f.value),
      h('details',{},h('summary',{},'View approved source'),h('blockquote',{},f.quote),h('small',{},[f.reviewSource,f.speaker,f.source,f.locator].filter(Boolean).join(' · ')))))),
    chart.length>0&&panel(cardHead('Chart evidence','Synthetic FHIR R4'),chart.map(c=>h('div',{class:'item'},h('h3',{},c.label),h('p',{},c.value),h('small',{},c.locator)))),
    b.followup&&panel(cardHead('Patient follow-up'),h('p',{},b.followup.question),h('blockquote',{},b.followup.answer||'Unanswered')))
}
