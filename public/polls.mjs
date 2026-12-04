import { api, badge, btn, cardHead, empty, field, fmt, h, head, icon, note, panel, pct, select, stat, table, toast } from './ui.mjs'

const channels = [['', 'Any permitted channel'], ['email', 'Email'], ['sms', 'SMS'], ['call', 'Phone call']]
const questionTypes = [['single','Single choice'], ['multi','Multiple choice'], ['numeric','Number'], ['text','Written answer']]
const labels = new Map([...channels, ...questionTypes, ['queued','Queued'], ['delivered','Delivered'], ['failed','Failed'],
  ['completed','Completed'], ['opted_out','Opted out'], ['declined','Declined'], ['released','Released'], ['draft','Draft']])
const inviteText = 'Wardlight invites you to a short community survey. Taking part is optional.'
const defaultQuestion = 'In the last 30 days, did pharmacy opening hours make it difficult to pick up a prescription?'
const display = value => labels.get(value) || value
const dateLabel = value => new Date(value).toLocaleString(undefined, {dateStyle:'medium', timeStyle:'short'})
const statusBadge = status => badge(display(status), ['completed','delivered','released'].includes(status) ? 'mint' : 'gold')

function localInput(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16)
}

function comparableWaves(current,waves) {
  const signature=wave=>JSON.stringify([wave.question,wave.type,wave.options,wave.recallPeriod])
  const comparable=waves.filter(w=>signature(w)===signature(current) && w.status==='released')
    .sort((a,b)=>Date.parse(a.opensAt)-Date.parse(b.opensAt))
  if (comparable.length<2) return null
  const choices=['single','multi'].includes(current.type)?current.options:[]
  return panel(cardHead('Across poll waves','Waves with the same wording, response options and recall period.'),
    table(['Opened','Frozen panel','Invited','Recorded replies',...choices],
      comparable.map(w=>[dateLabel(w.opensAt),w.panelName,fmt(w.counts.invited),fmt(w.counts.responded),
        ...choices.map(option=>pct(w.answers[option]||0,w.counts.responded))])),
    h('p',{class:'source'},'Answer shares use recorded respondents in each wave. Recruitment and response patterns can change between panels.'))
}

function waveReport(wave,waves) {
  const {counts} = wave
  const stats = h('div',{class:'stats'},
    stat('Invited',counts.invited,'Frozen panel invitations','group'),
    stat('Reached',counts.reached,pct(counts.reached,counts.invited)+' of invited','message'),
    stat('Recorded replies',counts.responded,pct(counts.responded,counts.reached)+' of reached','check'),
    stat('Scenario replies',counts.simulated,'Simulated separately','waves'))
  const shares = wave.groups.length ? table(['Borough','Invited','Recorded replies','Scenario replies'],
    wave.groups.map(group => [group.label,
      fmt(group.invited)+' · '+pct(group.invited,counts.invited),
      fmt(group.responded)+' · '+pct(group.responded,counts.responded),
      fmt(group.simulated)+' · '+pct(group.simulated,counts.simulated)])) :
    empty('Awaiting release','Outreach can release this wave from the delivery inbox.')
  const options = ['single','multi'].includes(wave.type) && wave.options.length ?
    table(['Answer','Recorded selections','Scenario selections'],wave.options.map(answer=>[answer,fmt(wave.answers[answer] || 0),fmt(wave.scenarioAnswers[answer] || 0)])) : null
  return h('div',{class:'stack'},stats,
    panel(cardHead('Who responded?', 'Each column shows a count and its share of that column’s total.'), shares,
      h('p',{class:'source'},'A recorded reply is entered through a private link or phone interview. The scenario models different response rates across boroughs.')),
    options && panel(cardHead('Answers',wave.type==='multi'?'Participants could select several answers.':wave.question),options),
    comparableWaves(wave,waves))
}

function waveComposer(ctx,panels,onCreated) {
  if (!panels.length) return panel(cardHead('Create a wave'),empty('Freeze a panel first','A frozen panel preserves the invited membership for your poll.'),h('div',{class:'actions'},btn('Open panel builder',()=>ctx.go('panels'),'primary','panel')))
  const currentPanel = panels.find(p=>p.id===ctx.shared.panelId)?.id || panels[0].id
  const panelPicker=select(panels.map(p=>[p.id,p.name+' · '+fmt(p.size)+' members']),currentPanel)
  const question=h('textarea',{maxlength:300,required:true,rows:3},ctx.shared.draftQuestion || defaultQuestion)
  const choices=h('textarea',{maxlength:1500,rows:3},'Yes\nNo\nPrefer not to answer')
  const choicesField=field('Answer options',choices,'Enter one option per line, up to 12.')
  const type=select(questionTypes,'single',()=>{choicesField.style.display=['single','multi'].includes(type.value)?'':'none'})
  const recall=h('input',{type:'text',maxlength:80,required:true,value:'Last 30 days'})
  const delivery=select(channels,'')
  const opens=h('input',{type:'datetime-local',required:true,value:localInput(new Date())})
  const closes=h('input',{type:'datetime-local',required:true,value:localInput(new Date(Date.now()+7*86400000))})
  const submit=btn('Save draft wave',async()=>{
    for (const input of [question,recall,opens,closes]) if (!input.reportValidity()) return
    const opensAt = new Date(opens.value), closesAt = new Date(closes.value)
    if (closesAt <= opensAt || closesAt <= new Date()) throw new Error('Choose a closing time after opening and in the future.')
    const options=choices.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
    if (['single','multi'].includes(type.value) && (options.length<2 || options.length>12 || options.some(x=>x.length>120) || new Set(options).size!==options.length))
      throw new Error('Provide 2–12 distinct choices, each up to 120 characters.')
    const created=await api('waves',{panelId:panelPicker.value,question:question.value,type:type.value,options,
      recallPeriod:recall.value,preferredChannel:delivery.value || null,opensAt:opensAt.toISOString(),closesAt:closesAt.toISOString()})
    ctx.shared.panelId=panelPicker.value
    ctx.shared.draftQuestion=''
    onCreated(created)
    toast('Draft saved. Outreach can now release this wave.')
  },'primary','check')
  return panel(cardHead('Create a wave','Choose a frozen panel and the exact wording participants will see.'),
    h('div',{class:'stack'},field('Frozen panel',panelPicker),field('Poll question',question),
      h('div',{class:'formrow'},field('Answer type',type),field('Recall period',recall)),choicesField,
      h('details',{},h('summary',{},'Schedule and delivery preferences'),field('Preferred channel',delivery,'Other authorized channels may be used when the preferred channel is unavailable.'),
        h('div',{class:'formrow'},field('Opens',opens),field('Closes',closes)),h('small',{},'Times use this device’s timezone.')),
      h('div',{class:'actions tight'},submit)))
}

export async function wavesPage(ctx) {
  const [{panels},{waves}]=await Promise.all([api('panels'),api('waves')])
  const body=h('div',{class:'stack'})
  let selected=waves.find(w=>w.id===ctx.shared.waveId) || waves[0]
  let composing=Boolean(ctx.shared.draftQuestion || !selected || (ctx.shared.panelId && selected.panelId!==ctx.shared.panelId))
  function show() {
    const newButton=selected && btn(composing?'View wave results':'Create wave',()=>{composing=!composing;show()},'primary',composing?'waves':'plus')
    body.replaceChildren(head('Poll waves','Ask a versioned question and compare invitations with recorded replies.',newButton))
    if (composing) {
      body.append(waveComposer(ctx,panels,created=>{
        waves.unshift(created); selected=created; ctx.shared.waveId=created.id;composing=false;show()
      }))
      return
    }
    const choose=select(waves.map(w=>[w.id,w.question+' · '+w.panelName]),selected.id,()=>{
      selected=waves.find(w=>w.id===choose.value);ctx.shared.waveId=selected.id;ctx.shared.panelId=selected.panelId;show()
    })
    body.append(panel(field('Poll wave',choose),h('div',{class:'section-actions item'},h('div',{},h('h3',{},selected.question),
      h('p',{},selected.panelName+' · '+selected.recallPeriod+' · '+display(selected.type)),h('small',{},dateLabel(selected.opensAt)+' – '+dateLabel(selected.closesAt))),
      statusBadge(selected.status)),h('div',{class:'actions tight'},btn('Open delivery inbox',()=>{ctx.shared.waveId=selected.id;ctx.go('inbox')},'primary','inbox'))),
      waveReport(selected,waves))
  }
  show()
  return body
}

export async function signalsPage(ctx) {
  const source=ctx.shared.signalSource || 'all'
  const {signals,threshold}=await api('signals?source='+source)
  const choices=select([['all','All patients'],['entered','Entered intakes'],['seeded','Seeded examples']],source,()=>{ctx.shared.signalSource=choices.value;ctx.refresh()})
  return h('div',{class:'stack'},head('Community signals','Explore concerns that research participants volunteered, then ask a follow-up question.'),
    field('Patient source',choices),
    ...signals.map(signal=>panel(cardHead(signal.theme,signal.area+' · '+signal.period,badge('Volunteered mentions','mint')),
      h('div',{class:'columns'},h('div',{},h('h3',{},fmt(signal.contributors)+' contributors mentioned this concern'),
        h('p',{class:'help'},fmt(signal.denominator)+' people in the research pool. Each contributor counts once per theme.'),h('div',{class:'actions'},
          btn('Draft follow-up poll',()=>{ctx.shared.draftQuestion=signal.question;ctx.go('waves')},'primary','message'))),
        h('div',{},h('h3',{},'Action to evaluate'),h('p',{},signal.action))),h('p',{class:'source'},signal.source))),
    signals.length===0 && empty('No publishable signals','Themes appear after the disclosure threshold is met.'),
    h('p',{class:'help'},'Groups below '+fmt(threshold)+' contributors and their complementary cells are suppressed. Volunteering a concern and answering a poll have different denominators.'))
}

export async function inboxPage(ctx) {
  const {waves}=await api('waves')
  const body=h('div',{class:'stack'})
  if (!waves.length) {
    body.append(head('Delivery inbox','Release waves and record replies from the synthetic inbox.'),
      panel(empty('No waves to release','Create a poll draft from a frozen panel.'),h('div',{class:'actions'},btn('Open poll waves',()=>ctx.go('waves'),'primary'))))
    return body
  }
  let selected=waves.find(w=>w.id===ctx.shared.waveId) || waves[0]
  let channel='', offset=0, generation=0
  const pageSize=15
  async function show() {
    const turn=++generation
    const query=new URLSearchParams({waveId:selected.id,channel,offset:String(offset),limit:String(pageSize)})
    const page=await api('inbox?'+query)
    if (turn!==generation) return
    const choose=select(waves.map(w=>[w.id,w.question]),selected.id,async()=>{
      selected=waves.find(w=>w.id===choose.value);ctx.shared.waveId=selected.id;offset=0;await show()
    })
    const filter=select([['','All channels'],...channels.slice(1)],channel,async()=>{channel=filter.value;offset=0;await show()})
    async function run(action,request,message) {
      const next=await api('waves/'+selected.id+'/'+action,request)
      waves[waves.findIndex(w=>w.id===selected.id)]=next
      selected=next; await show();toast(message)
    }
    const {counts}=selected
    const isReleased=selected.status==='released'
    const actionBar=h('div',{class:'actions tight'},
      !isReleased && btn('Release wave',()=>run('release',{dispatch:false},'Invitations queued for simulated delivery.'),'primary','check'),
      isReleased && counts.pending>0 && btn('Dispatch invitations',()=>run('dispatch',{},'Dispatch completed. The inbox shows the delivery receipts.'),'primary','message'),
      isReleased && !selected.simulationRun && counts.pending===0 && btn('Simulate attrition',()=>run('simulate',{},'Scenario replies are available in the planner’s wave report.')),
      btn('View wave results',()=>{ctx.shared.waveId=selected.id;ctx.shared.panelId=null;ctx.go('waves')},'quiet'))
    const rows=page.invitations.map(inv=>{
      const accessible=['delivered','completed'].includes(inv.status)
      const link=accessible ? h('a',{class:'btn',href:inv.url,target:'_blank',rel:'noopener noreferrer'},
        inv.channel==='call' ? (inv.status==='completed'?'Correct call reply':'Record phone reply') : 'Open survey') : '—'
      return [inv.recipient,display(inv.channel) || 'Unavailable',statusBadge(inv.status),link]
    })
    const pagination=h('div',{class:'section-actions'},h('small',{},page.total ? (offset+1)+'–'+Math.min(offset+pageSize,page.total)+' of '+fmt(page.total) : '0 invitations'),
      h('div',{class:'actions'},offset>0 && btn('Previous',async()=>{offset-=pageSize;await show()}),
        offset+pageSize<page.total && btn('Next',async()=>{offset+=pageSize;await show()})))
    body.replaceChildren(head('Delivery inbox','Release a wave, inspect simulated receipts, and record phone interviews.'),
      panel(field('Poll wave',choose),h('div',{class:'section-actions item'},h('div',{},h('h3',{},selected.question),
        h('p',{},selected.recallPeriod+' · Closes '+dateLabel(selected.closesAt))),statusBadge(selected.status)),
        h('details',{},h('summary',{},'Invitation preview and phone script'),h('blockquote',{},inviteText),
          h('p',{class:'help'},'On the phone, ask “May I read you the question?” Record the participant’s own answer.')),
        h('div',{class:'actions'},actionBar)),
      h('div',{class:'stats'},stat('Queued',counts.pending,'Awaiting dispatch','clock'),stat('Reached',counts.reached,'Simulated delivery receipts','message'),
        stat('Failed',counts.failed,'Unreached invitations','inbox'),stat('Recorded replies',counts.recorded,'Link or phone entries','check')),
      panel(cardHead('Test inbox','Fictional recipients and simulated delivery receipts.'),h('div',{class:'formrow'},field('Channel filter',filter)),
        rows.length ? table(['Recipient','Channel','Status','Action'],rows) :
          empty(isReleased?'No invitations match this filter':'Wave is in draft',isReleased?'Change the channel filter.':'Release the wave to queue its invitations.'),pagination))
  }
  await show()
  return body
}

function answerInput(survey) {
  if (['single','multi'].includes(survey.type)) {
    const multi=survey.type==='multi'
    const chosen=Array.isArray(survey.answer) ? survey.answer : [survey.answer]
    const inputs=survey.options.map(value=>h('input',{type:multi?'checkbox':'radio',name:'answer',value,checked:chosen.includes(value)}))
    return {el:h('fieldset',{class:'stack'},h('legend',{},multi?'Select all that apply':'Choose one answer'),
      inputs.map((input,i)=>h('label',{class:'check'},input,h('span',{},survey.options[i])))),
      read:()=>{const values=inputs.filter(input=>input.checked).map(input=>input.value);if(!values.length)throw new Error('Choose an answer to submit.');return multi?values:values[0]}}
  }
  const numeric=survey.type==='numeric'
  const input=numeric?h('input',{type:'number',step:'any',required:true,value:survey.answer??''}):h('textarea',{required:true,maxlength:1000,rows:4},survey.answer??'')
  return {el:field(numeric?'Numerical answer':'Your answer',input),read:()=>{
    if (!input.reportValidity() || !input.value.trim()) throw new Error('Enter an answer to submit.')
    return numeric ? input.valueAsNumber : input.value.trim()
  }}
}

export async function surveyPage(token) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token || '')) throw new Error('This survey link is invalid.')
  const path='survey/'+encodeURIComponent(token)
  let survey=await api(path)
  const body=h('div',{class:'stack'})
  let editing=false,confirmWithdrawal=false
  async function submit(request) {
    survey=await api(path,{...request,questionVersion:survey.questionVersion})
    editing=false; confirmWithdrawal=false; show()
  }
  function show() {
    body.replaceChildren(head(survey.channel==='call'?'Phone interview':'Community survey','Harbor Hospital · Fictional demonstration'))
    if (['opted_out','declined'].includes(survey.status)) {
      body.append(panel(empty(survey.status==='opted_out'?'Contact preference updated':'Invitation declined',
        survey.status==='opted_out'?'Future research contact has been disabled for this fictional recipient.':'Your decision has been recorded.')))
      return
    }
    if (survey.status==='queued' || survey.status==='failed') {body.append(panel(empty('Invitation unavailable','This invitation has not been delivered.')));return}
    if (survey.status==='completed' && !editing) {
      body.append(panel(cardHead('Answer recorded','One active reply is counted for this invitation.',badge('Completed','mint')),
        h('h3',{},survey.question),h('blockquote',{},[].concat(survey.answer).join(', ')),btn('Correct answer',()=>{editing=true;show()})))
    } else {
      const input=answerInput(survey)
      body.append(panel(cardHead(survey.question,survey.recallPeriod),
        survey.channel==='call' && note('Coordinator-recorded response','Read the question exactly as written. Enter the participant’s own answer.'),
        h('div',{class:'stack'},input.el,h('small',{},'Closes '+dateLabel(survey.closesAt)),
          h('div',{class:'actions tight'},btn(editing?'Save correction':'Submit answer',()=>submit({answer:input.read()}),'primary','check'),
            !editing && btn('Decline this invitation',()=>submit({action:'decline'}),'quiet')))))
    }
    body.append(confirmWithdrawal ? panel(cardHead('Stop future research contact?','This removes the fictional participant from pending outreach and future selection.'),
      h('div',{class:'actions'},btn('Confirm opt-out',()=>submit({action:'withdraw'}),'danger'),btn('Keep contact preference',()=>{confirmWithdrawal=false;show()}))) :
      btn('Opt out of future contact',()=>{confirmWithdrawal=true;show()},'quiet'))
  }
  show()
  return body
}
