import {h,icon,api,btn,badge,head,cardHead,panel,field,select,note,empty,copyText,toast,errorText} from './ui.mjs'
import {demoPassages,pastePassages,directPassages,readChatGPTFile,conversationPassages,proposeFindings,makeSubmission,followupQuestion,followupOptions,chatGPTContextPassages} from '/src/intake/index.mjs'
import {openChatGPTReview} from './chatgpt-review.mjs'

const option=(name,detail,symbol,fn)=>h('button',{class:'choice',type:'button',onclick:fn},icon(symbol),h('span',{},h('strong',{},name),h('small',{},detail)))
const progress=(n,text)=>h('div',{},h('div',{class:'progress','aria-hidden':'true'},[1,2,3].map(i=>h('span',{class:i<=n?'done':''}))),h('p',{class:'step'},'Step '+n+' of 3 · '+text))
const check=(title,description,input)=>h('label',{class:'check'},input,h('span',{},title,h('small',{},description)))
const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
const speakerName=s=>s==='assistant'?'Assistant':'Patient'
export async function intakePage(ctx){
  const current=await api('session')
  if(!current.paired){
    const join=btn('Open fictional visit',async()=>{const v=await api('visits',{});await api('pair',{token:v.token,verificationCode:v.verificationCode});ctx.refresh()},'primary','intake')
    return h('div',{class:'stack'},head('Visit intake','Patient workspace · Harbor Hospital'),
      h('section',{class:'casehero'},h('div',{class:'casecopy'},h('p',{class:'eyebrow'},'Patient check-in'),h('h2',{},'Bring your conversation into the visit.'),h('p',{},'Choose the words your clinician sees. You can review, correct, or skip every excerpt before it becomes part of the visit brief.'),
        h('div',{class:'actions'},join,btn('Pair a phone',ctx.openPair,'secondary','qr'))),
        h('div',{class:'casefile'},h('div',{class:'section-actions'},icon('brief',26),badge('Fictional visit','mint')),h('h3',{},'Morning headaches'),h('p',{},'Ambulatory care · New York City'),h('hr',{class:'rule'}),h('div',{class:'casefield'},'Visit request',h('strong',{},'V031')),h('div',{class:'casefield'},'Requested by',h('strong',{},'Harbor Hospital')))),
      panel(cardHead('What happens to your information?'),h('div',{class:'pathcards'},
        [['message','Find relevant context','Ask Wardlight in ChatGPT or search across a chat archive on this device.'],
         ['intake','Review the evidence','Inspect the speaker and original words. Your corrections are recorded as your own statements.'],
         ['lock','Choose the purpose','Approve the visit brief, optional community research, and permission for follow-up separately.']]
        .map(([symbol,title,body])=>h('article',{},icon(symbol,21),h('h3',{},title),h('p',{},body))))),
      note('Use fictional information','Use the sample conversations or a made-up patient for this technical pilot.'))
  }
  const visit=await api('visit'),root=h('div',{class:'stack'})
  const permitKey='wardlight:chatgpt:'+visit.scope.tenantId+':'+visit.scope.personId+':'+visit.scope.encounterId
  function rememberPermit(permit){
    ctx.shared.chatgptPermit=permit
    try{
      if(permit) sessionStorage.setItem(permitKey,JSON.stringify(permit))
      else sessionStorage.removeItem(permitKey)
    }catch{/* The open tab also holds the permit in memory. */}
  }
  function getPermit(){
    let permit=ctx.shared.chatgptPermit
    if(!permit){try{permit=JSON.parse(sessionStorage.getItem(permitKey))}catch{/* Storage is optional. */}}
    if(permit && /^[a-f0-9]{64}$/.test(permit.resumeCode) && Date.parse(permit.expiresAt)>Date.now()) return permit
    rememberPermit(null)
    return null
  }
  let passages=[],candidates=[],decisions={},submissionKey=key(),searchInfo=null
  let care=Boolean(visit.grants?.care),research=Boolean(visit.grants?.research),contact=visit.contact || 'none',followup=visit.followup||''
  function mount(...parts){root.replaceChildren(head('Visit intake','Patient workspace · Fictional visit '+visit.scope.encounterId),...parts)}
  function start(){
    searchInfo=null
    mount(progress(1,'Find visit context'),panel(cardHead('Find relevant information for this visit','Wardlight can assemble a draft from fictional chats about morning headaches. You choose what reaches the clinician.'),
      h('div',{class:'intronav'},current.chatgptHandoff&&option('Use ChatGPT context','Let your own ChatGPT select relevant context for this visit.','message',()=>useChatGPT()),
        option('Search chat history','Find matching passages across a ChatGPT export on this device.','brief',searchHistory)),
      h('details',{class:'source-options'},h('summary',{},'Other ways to add information'),h('div',{class:'intronav'},
        option('Use fictional conversation','Review a single example transcript.','message',()=>review(demoPassages(visit.scope))),
        option('Bring an AI answer','Paste selected text you already have.','intake',()=>source('paste')),
        option('Import selected chats','Choose a specific thread and branch.','brief',()=>source('file')),
        option('Answer directly','Describe the visit in your own words.','group',()=>source('direct'))))),
      ...(visit.version?[panel(cardHead('Previous submission','Saved review version '+visit.version),
        h('p',{},visit.findings.filter(f=>f.purposes.length).length+' approved items with an active purpose.'),
        btn('Review sharing permissions',()=>{passages=[];candidates=[];decisions={};permissions()}))]:[]))
  }
  function useChatGPT(recover=false){
    const result=h('div',{class:'stack','aria-live':'polite'})
    const feedback=h('p',{role:'status',class:'help'})
    const controls=h('div',{class:'actions'})
    async function authorize(replace){
      let permit
      try{permit=await api('chatgpt/permit',{version:2,replace})}
      catch(err){
        feedback.textContent=errorText(err)
        if(err.status===409) controls.replaceChildren(fresh())
        return
      }
      rememberPermit(permit);showReady(permit)
    }
    const fresh=()=>btn('Enable a fresh draft',()=>authorize(true),'secondary','message')
    function showReady(permit){
      controls.replaceChildren()
      feedback.textContent=''
      const prompt='@Wardlight Prepare a visit review about morning headaches using only our fictional patient case. Use relevant context you have available. Leave out unrelated or uncertain details.'
      const open=btn('Open my draft',async()=>{
        try{
          const statements=await openChatGPTReview(permit.resumeCode)
          rememberPermit(null);reviewContext(statements)
        }catch(err){
          feedback.textContent=errorText(err)
          if(err.status===410){rememberPermit(null);result.replaceChildren();controls.replaceChildren(fresh())}
        }
      },'primary','brief')
      result.replaceChildren(h('div',{class:'receipt'},h('strong',{},'Ready for one draft'),h('p',{},'Ask ChatGPT to prepare the fictional visit with Wardlight. When it replies, return here and choose Open my draft, or follow the review link in ChatGPT.'),
        h('blockquote',{},prompt),h('small',{},'Permission expires '+new Date(permit.expiresAt).toLocaleTimeString()+'.')),
        h('div',{class:'actions tight'},h('a',{class:'btn secondary',href:'https://chatgpt.com/',target:'_blank',rel:'noopener noreferrer'},'Open ChatGPT'),open,btn('Copy example request',()=>copyText(prompt))))
      if(recover) controls.replaceChildren(fresh())
    }
    const prior=getPermit()
    if(prior) showReady(prior)
    else controls.append(recover?fresh():btn('Enable one ChatGPT draft',()=>authorize(false),'primary','message'))
    mount(progress(1,'Use ChatGPT context'),panel(cardHead('Use ChatGPT context','Start with fictional chats in your personal ChatGPT account.'),
      h('p',{},'Give Wardlight permission to receive up to six short, assistant-authored statements when you invoke its tool in ChatGPT. ChatGPT selects the context it can access. You will review the draft before adding anything to the visit record.'),
      controls,result,feedback,h('details',{class:'source-options'},h('summary',{},'If Wardlight is missing in ChatGPT'),h('p',{},'Open Plugins in the same account, find Wardlight under your personal plugins, and install or connect it. Start a new chat and select the plugin. Archive search is available on this device if the plugin is unavailable.')),
      h('div',{class:'actions'},btn('Back to sources',start,'quiet'))))
  }
  function searchHistory(){
    const complaint=h('input',{value:'Morning headaches',maxlength:120,type:'text'})
    const status=h('p',{class:'help',role:'status','aria-live':'polite'})
    let worker=null
    const stop=()=>{worker?.terminate();worker=null}
    const search=(file,fixture)=>{
      stop()
      if(!complaint.value.trim()){status.textContent='Enter a visit topic to search for.';return}
      status.textContent='Searching conversations on this device…'
      try{worker=new Worker('/history-worker.mjs',{type:'module'})}
      catch{status.textContent='This browser could not start the local search. Try a current browser or import a single chat.';return}
      const navStop=()=>stop()
      window.addEventListener('hashchange',navStop,{once:true})
      const finish=()=>{stop();window.removeEventListener('hashchange',navStop)}
      worker.onmessage=({data})=>{
        finish()
        if(!status.isConnected)return
        if(data.error){status.textContent=data.error;return}
        const {stats,passages:found,candidates:matches}=data.result
        const detail=stats.scannedThreads+' of '+stats.totalThreads+' conversations searched · '+stats.matchedThreads+' with matches · '+stats.returnedMatches+' excerpts shown'+(stats.skippedThreads?' · '+stats.skippedThreads+' skipped (unreadable or ambiguous)':'')
        if(!matches.length){status.textContent=detail+'. No matching excerpts. Try a different topic or choose another source.';return}
        review(found,matches,(fixture?'Fictional chat archive. ':'Selected chat archive. ')+detail)
      }
      worker.onerror=()=>{finish();status.textContent='Local search could not finish. Try a smaller export or import one thread.'}
      worker.postMessage({file,fixture,scope:visit.scope,complaint:complaint.value.trim()})
    }
    const file=h('input',{type:'file',accept:'.zip,.json',onchange:()=>{if(file.files[0])search(file.files[0],false)}})
    mount(progress(1,'Search chat history'),panel(cardHead('Search chat history','Wardlight searches the active branches across the archive for your visit topic and related actions.'),
      h('div',{class:'stack'},field('Visit topic',complaint),field('Choose a ChatGPT export',file,'Choosing a ZIP or conversation JSON starts a local search. Only approved excerpts can enter the visit record. Use fictional material for the pilot.'),
        btn('Search fictional chat history',()=>search(null,true),'primary','brief'),status),
      h('div',{class:'actions'},btn('Back to sources',()=>{stop();start()},'quiet'))))
  }
  function source(mode){
    const area=h('textarea',{maxlength:mode==='direct'?4000:100000,placeholder:mode==='direct'?'I have had…':'Paste your selected fictional text here'})
    const ownMessage=select([['summary','AI-authored answer'],['transcript','Original messages with speaker labels'],['self','My own message']],'summary')
    const sourceEl=h('div',{class:'stack'})
    if(mode==='file'){
      const choices=h('div',{class:'stack'}),status=h('p',{class:'help',role:'status'})
      const file=h('input',{type:'file',accept:'.json,.zip',onchange:async()=>{
        choices.replaceChildren();if(!file.files[0])return;status.textContent='Reading conversation files on this device…'
        try{const threads=await readChatGPTFile(file.files[0]);let thread=threads[0]
          const branchBox=h('div',{});let branch
          const drawBranch=()=>{const options=thread.branches.map(b=>[b.id,b.label]);if(!thread.activeBranchId)options.unshift(['','Choose a branch']);branch=select(options,thread.activeBranchId||'');branchBox.replaceChildren(field('Conversation branch',branch))}
          const chooser=select(threads.map((t,i)=>[String(i),t.title]),'0',()=>{thread=threads[Number(chooser.value)];drawBranch()})
          drawBranch();status.textContent=threads.length+' conversation'+(threads.length===1?'':'s')+' available locally.'
          choices.append(field('Conversation',chooser),branchBox,btn('Review selected thread',()=>{if(!branch.value)throw new Error('Choose which conversation branch to review.');review(conversationPassages(thread,visit.scope,branch.value))},'primary'))
        }catch(e){status.textContent=errorText(e)}
      }})
      sourceEl.append(field('ChatGPT export ZIP or conversation JSON',file,'Unselected conversations and attachments stay on your device.'),status,choices)
    }else{
      if(mode==='paste'){
        sourceEl.append(field('Source of pasted text',ownMessage))
      }
      sourceEl.append(field(mode==='direct'?'What brought you in, what did you try, and what happened?':'Selected fictional messages',area),
        btn('Review excerpts',()=>{
          let p
          if(mode==='direct') p=directPassages(area.value,visit.scope)
          else if(ownMessage.value==='transcript') p=pastePassages(area.value,visit.scope)
          else p=pastePassages(area.value,visit.scope,{defaultSpeaker:ownMessage.value==='self'?'patient':'assistant',recognizeSpeakers:false})
          review(p)
        },'primary'))
    }
    mount(progress(1,'Choose a source'),panel(cardHead({paste:'Bring an AI answer',file:'Import selected chats',direct:'Answer directly'}[mode]),sourceEl,h('div',{class:'actions'},btn('Back to sources',start,'quiet'))))
  }
  function review(p,matched=null,info=null){
    passages=p;candidates=matched??proposeFindings(p,visit.scope);decisions={};submissionKey=key();searchInfo=info
    if(!candidates.length){toast('No text excerpts were found. Choose another source.');return}
    drawReview()
  }
  function drawReview(){
    const rows=candidates.map((c,i)=>{
      const d=decisions[c.id]??={action:'skip'}
      const purposeOptions=[['care','Visit care'],['research','Community research'],['both','Both purposes']]
      const dest=select(purposeOptions,d.purposes?.length===2?'both':d.purposes?.[0]||c.purpose,()=>{d.purposes=dest.value==='both'?['care','research']:[dest.value]})
      const editor=h('div',{})
      const change=select([['skip','Skip'],['accept','Accept as written'],['edit','Correct the value'],['reject','Reject'] ],d.action,()=>{d.action=change.value;drawEdit()})
      const drawEdit=()=>{
        editor.replaceChildren()
        if(d.action==='edit'){const input=h('input',{type:'text',value:d.value??c.value,maxlength:1000,oninput:()=>d.value=input.value});d.value=input.value;editor.append(field('Your corrected value',input,'Your correction is saved as a patient statement alongside the original excerpt.'))}
      };drawEdit()
      return h('article',{class:'item'},h('div',{class:'section-actions'},h('h3',{},c.label),badge(c.purpose==='care'?'Visit care':'Optional research',c.purpose==='care'?'blue':'mint')),
        h('blockquote',{},c.quote),h('p',{class:'help'},speakerName(c.speaker)+' · '+c.source+' · '+(c.sourceDate?c.sourceDate.slice(0,10):'Date unknown')),
        h('details',{},h('summary',{},'Evidence details'),h('p',{class:'mono'},c.locator),h('p',{},c.uncertainty)),
        h('div',{class:'formrow'},field('Review decision for excerpt '+(i+1),change),field('Sharing purpose for excerpt '+(i+1),dest)),editor)
    })
    mount(progress(2,'Review excerpts'),panel(cardHead('Review each excerpt','Choose Accept or Correct for each item you want to share.'),searchInfo&&h('p',{class:'receipt'},searchInfo),rows,
      h('div',{class:'actions'},btn('Continue to sharing',permissions,'primary'),btn('Change source',start))))
  }
  function permissions(){
    const approved=candidates.filter(c=>['accept','edit'].includes(decisions[c.id]?.action))
    const count=(p)=>approved.filter(c=>(decisions[c.id].purposes||[c.purpose]).includes(p)).length
    const ci=h('input',{type:'checkbox',checked:care}),ri=h('input',{type:'checkbox',checked:research})
    const contactSelect=select([['none','No recontact'],['email','Email'],['sms','SMS'],['call','Phone call']],contact)
    const area=select([['','Skip'],['bronx','Bronx'],['brooklyn','Brooklyn'],['manhattan','Manhattan'],['queens','Queens'],['staten-island','Staten Island']],visit.researchProfile?.area||'')
    const age=h('input',{type:'number',min:0,max:125,step:1,value:visit.researchProfile?.age??'',placeholder:'Optional'})
    const profile=h('div',{class:'formrow'},field('Self-reported borough',area),field('Self-reported age in years',age))
    const fu=select([['','Leave unanswered'],...followupOptions.map(f=>[f,f])],followup)
    const chartBox=panel(cardHead('One chart follow-up','Synthetic FHIR R4 · Active prescription order and medication list'),field(followupQuestion,fu))
    const choices=h('div',{class:'stack'},check('Use for visit care',count('care')+' newly selected care excerpts. The clinician can see approved information for this visit.',ci),
      check('Use for community research',count('research')+' newly selected research excerpts. Personal context can contribute to permitted research.',ri))
    const update=()=>{care=ci.checked;research=ri.checked;chartBox.hidden=!care;profile.hidden=!research}
    ci.addEventListener('change',update);ri.addEventListener('change',update);update()
    const details=field('Permission to recontact',contactSelect,'A separate permission for a simulated survey invitation.')
    const error=h('p',{role:'alert',class:'help'})
    let lastBody='',retryKey=submissionKey
    const submit=btn('Submit sharing choices',async()=>{
      try{
        update();contact=contactSelect.value;followup=fu.value
        const args={scope:visit.scope,passages,candidates,decisions,grants:{care,research},expectedVersion:visit.version,idempotencyKey:retryKey}
        const payload=makeSubmission(args)
        const body={...payload,followup:care?followup:'',contact,researchProfile:research?{area:area.value||null,age:age.value===''?null:Number(age.value)}:null}
        const compare=JSON.stringify({...body,idempotencyKey:null});if(lastBody&&lastBody!==compare){retryKey=key();body.idempotencyKey=retryKey}lastBody=compare
        const saved=await api('review',body)
        passages=[];candidates=[];decisions={}
        mount(h('div',{class:'receipt'},h('h2',{},'Sharing choices saved'),h('p',{},'Review version '+saved.version+' · '+saved.findings.filter(f=>f.purposes?.length).length+' items with an active sharing purpose.')),
          panel(cardHead('Your choices'),h('p',{},'Visit care: '+(care?'approved':'off')+' · Community research: '+(research?'approved':'off')+' · Recontact: '+contact),
            h('div',{class:'actions'},ctx.session.roles.includes('clinician')&&btn('Open visit brief',()=>ctx.go('brief'),'primary'),btn('Return to intake',ctx.refresh))))
      }catch(e){error.textContent=errorText(e)}
    },'primary','check')
    mount(progress(3,'Sharing choices'),panel(cardHead('Choose how your information is used','You can finish with optional fields unanswered. Changing a grant also applies to previously saved items.'),choices,profile,h('hr',{class:'rule'}),details),chartBox,panel(error,h('div',{class:'actions tight'},submit,btn('Back',candidates.length?drawReview:start))))
  }
  function reviewContext(statements){
    review(chatGPTContextPassages(statements.join('\n'),visit.scope),null,'ChatGPT prepared this draft from context available to it. The statements are assistant-authored and need your confirmation.')
  }
  if(ctx.shared.chatgptDraft){
    const statements=ctx.shared.chatgptDraft
    delete ctx.shared.chatgptDraft
    rememberPermit(null);reviewContext(statements)
  }else if(ctx.shared.recoverChatGPT && current.chatgptHandoff){
    delete ctx.shared.recoverChatGPT
    useChatGPT(true)
  }else start()
  return root
}
export async function briefPage(ctx){
  const b=await api('brief')
  return h('div',{class:'stack'},head('Visit brief','Clinician workspace · Fictional ambulatory encounter',btn('Pair a phone',ctx.openPair,'secondary','qr')),
    !b.chart.length&&!b.findings.length?panel(empty('Awaiting approved visit information','The patient can review an excerpt and enable visit care in the intake.'),h('div',{class:'actions'},ctx.session.roles.includes('patient')&&btn('Open visit intake',()=>ctx.go('intake'),'primary'))):[
      b.discrepancies.length>0&&panel(cardHead('Needs reconciliation','The chart and patient describe different medication states.',badge('Clinician review','gold')),b.discrepancies.map(d=>h('div',{class:'item'},h('h3',{},d.label),h('p',{},d.chart),h('blockquote',{},d.patient),h('small',{},d.locator)))),
      h('div',{class:'columns'},panel(cardHead('Patient-reviewed findings','Approved for this visit',badge(String(b.findings.length),'blue')),
        b.findings.length?b.findings.map(f=>h('div',{class:'item'},h('h3',{},f.label),h('p',{},f.value),h('details',{},h('summary',{},'View approved source'),h('blockquote',{},f.quote),h('p',{},f.reviewSource+' · Original speaker: '+speakerName(f.speaker)),h('small',{},f.source+' · '+f.locator+' · '+(f.sourceDate?.slice(0,10)||'Date unknown'))))):empty('No excerpts shared','The patient approved care use without selecting conversation excerpts.')),
        panel(cardHead('Chart evidence','Synthetic FHIR R4'),b.chart.map(c=>h('div',{class:'item'},h('h3',{},c.label),h('p',{},c.value),h('small',{},c.locator))))),
      b.followup&&panel(cardHead('Patient follow-up'),h('p',{},b.followup.question),h('blockquote',{},b.followup.answer||'Unanswered'))])
}

