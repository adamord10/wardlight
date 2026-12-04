import {api,badge,btn,cardHead,copyText,errorText,field,h,head,icon,panel,select} from './ui.mjs'
import {conversationPassages,pastePassages,readChatGPTFile} from '/src/intake/index.mjs'
import {extractProfileFacts} from '/src/intake/profile-search.mjs'
import {adamDemoFacts,adamDemoId} from '/src/intake/adam-demo.mjs'
import {openChatGPTReview} from './chatgpt-review.mjs'
import {availableFacts,mergeProfileFacts,profileEditor,profileSections} from './profile-form.mjs'

const option=(name,detail,symbol,fn)=>h('button',{class:'choice',type:'button',onclick:fn},icon(symbol),
  h('span',{},h('strong',{},name),h('small',{},detail)))
const privateLink=()=>h('a',{href:'#my-profile',class:'btn secondary'},'Open my private profile')
const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
const localScope={tenantId:'private-local',personId:'self',encounterId:'private-profile'}
const legacyFacts=statements=>statements.map(value=>({field:'clinicalNarrative',value,source:'chatgpt',
  context:'Assistant-authored summary from context available to ChatGPT.'}))

export async function intakePage(ctx){
  let current=await api('session')
  const personal=ctx.profileMode==='personal',mode=personal?'personal':'demo'
  if(personal&&!current.personalProfile) throw new Error('Sign in with the account that owns this profile.')
  async function pairDemo(){
    const invite=await api('visits',{})
    await api('pair',{token:invite.token,verificationCode:invite.verificationCode})
  }
  if(!personal&&!current.paired&&ctx.shared.openAdamDemo&&current.owner){
    await pairDemo()
    current=await api('session')
  }
  if(!personal&&!current.paired){
    const join=btn('Open fictional visit',async()=>{await pairDemo();ctx.refresh()},'primary','intake')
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
  let facts=saved.facts,dirty=false,message='',missingOnly=false,lastBody='',requestKey=key(),adamDraft=false,switchingCase=false
  const draftKey=permitKey+':'+adamDemoId
  const view=()=>({...saved,facts,contact:switchingCase?null:saved.contact,chartFacts:personal||adamDraft||saved.fixture===adamDemoId?[]:saved.chartFacts})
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
  // The fictional case can be reconstructed on reload. Store only its revision, never imported text.
  function rememberAdam(active){
    if(personal)return
    try{if(active)sessionStorage.setItem(draftKey,String(saved.version));else sessionStorage.removeItem(draftKey)}catch{}
  }
  function pendingAdam(){
    if(personal)return false
    try{return sessionStorage.getItem(draftKey)===String(saved.version)}catch{return false}
  }
  function openAdam(switchCase=false){
    if(personal)return
    if(adamDraft){message='These facts are already in your draft. Save profile to keep your changes.';start();return}
    if(saved.fixture===adamDemoId){
      message=dirty?'Your edits to Adam’s profile are ready to save.':'Adam’s saved profile is ready.'
      start();return
    }
    if((facts.length||saved.contact)&&!switchCase){
      mount(panel(cardHead('Switch this intake to Adam’s case?','This intake already contains another profile or draft. Saving Adam’s case will replace its profile fields.'),
        h('div',{class:'actions'},btn('Preview Adam’s case',()=>openAdam(true),'primary','intake'),btn('Keep current profile',start))))
      return
    }
    switchingCase=switchCase
    facts=adamDemoFacts()
    adamDraft=true;dirty=true;missingOnly=false;rememberAdam(true)
    message='Adam’s fictional case is ready. Review the details and save the profile.'
    start()
  }
  async function save(next,contact=switchingCase?null:undefined){
    const payload={expectedVersion:saved.version,facts:next,...(!personal&&adamDraft?{fixture:adamDemoId}:{}),...(!personal&&contact!==undefined?{contact}:{})}
    const compare=JSON.stringify(payload)
    if(compare!==lastBody){lastBody=compare;requestKey=key()}
    try{saved=await api(endpoint,{...payload,idempotencyKey:requestKey})}
    catch(e){
      if(e.status===409)throw new Error('This profile changed in another tab. Reopen the profile to see the latest version before saving.')
      throw e
    }
    rememberAdam(false);adamDraft=false;switchingCase=false;facts=saved.facts;dirty=false;message='Profile saved';start()
  }
  function editor(defs,withContact=false){
    mount(profileEditor(view(),defs,{back:start,save,includeContact:withContact&&!personal,personal}))
  }
  function stage(incoming,description){
    const known=new Set(saved.catalog.map(f=>f.id)),matches=incoming.filter(f=>known.has(f.field))
    const next=mergeProfileFacts(facts,matches)
    const count=next.length-facts.length
    if(count&&adamDraft)rememberAdam(false)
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
    if(!personal){rememberPermit(null);openAdam();return}
    const entries=Array.isArray(draft)?legacyFacts(draft):draft?.facts?.map(({field,value,context})=>({field,value,context,source:'chatgpt'}))
    if(!entries?.length)throw new Error('This draft has no supported profile facts.')
    rememberPermit(null)
    stage(entries,'ChatGPT prepared these details from the context available to it.')
  }
  function start(){
    const profile=view(),gaps=saved.catalog.filter(d=>!availableFacts(profile,d.id).length)
    const description=personal?'Use your own stated details to build your private profile.':
      saved.grants?.care===false?'Use fictional information. Your earlier choice to limit care sharing still applies.':
      'Use fictional information. Saved fields are available to your demo care team.'
    const openBrief=!personal&&saved.version>0&&saved.grants?.care&&current.roles.includes('clinician')
      ?btn('Open visit brief',()=>ctx.go('brief?patientId='+encodeURIComponent(saved.id)),'primary','brief'):null
    mount(panel(cardHead('Build your profile',description),
      h('div',{class:'profile-sources'},current.chatgptHandoff
        ?option('Use ChatGPT context',personal?'Prepare a draft in your connected ChatGPT account.':'Prepare Adam’s fictional case in ChatGPT or review it here.','message',()=>useChatGPT())
        :!personal&&option('Open Adam’s demo','Review a complete fictional visit on this device.','intake',()=>openAdam())),
      h('details',{class:'source-options'},h('summary',{},'Other ways to add information'),h('div',{class:'profile-sources'},
        option('Search chat history','Find stated details in a ChatGPT export on this device.','brief',()=>archive()),
        option('Patient form','Enter or update details directly.','intake',()=>editor(saved.catalog,true)),
        !personal&&option('Load fictional profile','Review Adam’s scripted case.','group',()=>openAdam()),
        option('Import selected chats','Choose one conversation and branch from an export.','brief',()=>selectedThread()),
        option('Bring an AI answer','Paste a summary, original messages, or your own words.','message',()=>pasteText())),
        !personal&&current.personalProfile&&h('div',{class:'actions'},privateLink()))),
      message&&h('div',{class:'receipt',role:'status'},h('strong',{},message),dirty?h('div',{class:'actions tight'},
        btn('Save profile',()=>save(facts),'primary','check'),btn('Discard draft',()=>{rememberAdam(false);adamDraft=false;switchingCase=false;facts=saved.facts;dirty=false;message='Draft discarded';start()}))
        :openBrief&&h('div',{class:'actions tight'},openBrief)),
      h('div',{class:'section-actions profile-toolbar'},h('div',{},h('h2',{},missingOnly?'Missing details':'Profile details'),
        h('p',{class:'help'},(saved.catalog.length-gaps.length)+' of '+saved.catalog.length+' fields available'),
        !personal&&(dirty||saved.version>0)&&h('p',{class:'help',role:'status'},dirty?h('strong',{},'Unsaved changes. Choose Save profile to keep them.'):
          [h('strong',{},'✓ Saved to Harbor Hospital'),saved.updatedAt?' · '+new Date(saved.updatedAt).toLocaleString():'',
            saved.grants?.care?' · listed in Patient directory':' · care sharing is off'])),
        h('div',{class:'actions tight'},btn(missingOnly?'Show all fields':'Show missing fields',()=>{missingOnly=!missingOnly;start()}),
          !message&&openBrief)),
      h('div',{class:'profile-sections'},profileSections(profile,{onEdit:editor,missingOnly})))
  }
  function useChatGPT(){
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
      const prompt=personal?'@Wardlight Prepare my private profile using my own stated information. Check the conversation and any remembered context available to you. Include stated details about school, work, schedule, neighborhood and address, self-described race or ethnicity, finances, family, living arrangements and community involvement. '+
        'Include allergies, medications, purchases, sleep, food, gut concerns and other health questions, with timing, frequency, actions and outcomes when available. Distinguish questions from reported conditions. '+
        'Include access barriers and community observations. Keep unknown fields empty and preserve uncertainty.':
        '@Wardlight Prepare Adam’s scripted fictional visit using the shared demo case. If the tool asks for a fact, use the fictional display name Adam. Send me the Wardlight review link.'
      status.textContent=''
      ready.replaceChildren(h('div',{class:'receipt'},h('strong',{},'Ready for one draft'),
        h('p',{},'Open the same ChatGPT account, choose Wardlight and send the request below. Then follow the link it returns or open the draft here.'),
        h('blockquote',{},prompt),h('small',{},'Connection expires at '+new Date(permit.expiresAt).toLocaleTimeString()+'.')),
        h('div',{class:'actions tight'},h('a',{class:'btn primary',href:'https://chatgpt.com/',target:'_blank',rel:'noopener noreferrer'},'Open ChatGPT'),
          btn('Open my draft',async()=>{
            try{receiveDraft(await openChatGPTReview(permit.resumeCode,mode))}
            catch(e){status.textContent=errorText(e);if(e.status===410){rememberPermit(null);ready.replaceChildren()}}
          },'secondary','brief'),btn('Copy request',()=>copyText(prompt))))
      controls.replaceChildren(fresh())
    }
    const casePreview=!personal&&h('section',{class:'item'},h('h3',{},'Adam’s fictional visit'),
      h('p',{},adamDemoFacts().find(f=>f.field==='visitReason')?.value),
      h('p',{class:'help'},'You can review the same case here without opening ChatGPT.'),
      btn('Review Adam’s demo here',()=>openAdam(),'secondary','intake'))
    mount(panel(cardHead('Use ChatGPT context',personal?'Choose what belongs in your private profile.':'The demo uses the same fictional patient for every participant.'),
      ready,status,controls,casePreview,h('details',{class:'source-options'},h('summary',{},'If Wardlight is missing in ChatGPT'),
        h('p',{},'Open Plugins in the same account, find Wardlight in your personal plugins and connect it. You can also import an export or enter details here.')),
      h('div',{class:'actions'},btn('Back to profile',start,'quiet'))))
    const prior=getPermit()
    if(prior)showReady(prior)
    else void authorize(false)
  }
  function archive(){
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
        stage(found,'Selected chat archive.'+(Number.isInteger(conversations)?' '+conversations+' conversations searched.':'')+
          (coverage?.skipped?' '+coverage.skipped+' skipped because a supported active branch could not be read.':''))
      }
      worker.onerror=()=>{if(active!==worker)return;stop();status.textContent='The archive could not be read. Try a conversation JSON or select a single thread.'}
      worker.postMessage({action:'profile',scope,file})
    }
    const file=h('input',{type:'file',accept:'.json,.zip',onchange:()=>{if(file.files[0])scan(file.files[0])}})
    mount(panel(cardHead('Search chat history','Wardlight reads supported conversations on this device and looks for details the speaker stated.'),
      field('Choose a ChatGPT export',file,(personal?'Choose your ZIP or conversations JSON.':'Choose a fictional ZIP or conversations JSON for the shared demo.')+
        ' You can edit the resulting fields before saving.'),
      status,h('div',{class:'actions'},btn('Back to profile',()=>{stop();start()},'quiet'))))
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
  }else if(!personal&&ctx.shared.openAdamDemo){
    delete ctx.shared.openAdamDemo;openAdam()
  }else if(ctx.shared.recoverChatGPT&&current.chatgptHandoff){
    delete ctx.shared.recoverChatGPT;useChatGPT()
  }else if(pendingAdam()){
    openAdam(true)
  }else start()
  return root
}

export {briefPage} from './clinician-brief.mjs'
