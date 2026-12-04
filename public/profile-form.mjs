import {badge, btn, cardHead, empty, field, h, panel, select} from './ui.mjs'

const sourceNames={chatgpt:'ChatGPT context', patient:'Patient entry', archive:'ChatGPT export', sample:'Fictional example', chart:'Synthetic chart'}
export const sourceName=source=>sourceNames[source] || 'Recorded source'
const copy=val=>structuredClone(val)
const present=value=>value!==undefined && value!==null && (Array.isArray(value)?value.length>0:String(value).trim()!=='')
const repeatable=new Set(['symptoms','allergies','medications','medicationUse','purchases','diagnoses','tests','clinicalNarrative','communityProblems'])
const readable=name=>String(name).replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase())
function contextText(value) {
  if (value==null) return ''
  if (Array.isArray(value)) return value.map(contextText).filter(Boolean).join(', ')
  if (typeof value==='object') return Object.entries(value).filter(([,v])=>present(v))
    .map(([k,v])=>readable(k)+' · '+contextText(v)).join('\n')
  return String(value)
}
function displayValue(def,value) {
  if (Array.isArray(value)) return value.map(v=>displayValue(def,v)).join(', ')
  return def?.options?.find(o=>o.id===value)?.label ?? String(value??'')
}
function factDetails(f) {
  const context=contextText(f.context)
  const ev=f.evidence
  return (context || ev) && h('details',{class:'fact-detail'},h('summary',{},'Context and source'),
    context && h('p',{class:'fact-context'},context),ev && h('div',{},ev.excerpt && h('blockquote',{},ev.excerpt),
      h('small',{},[ev.speaker && readable(ev.speaker),ev.locator,ev.sourceDate?.slice(0,10)].filter(Boolean).join(' · '))))
}
export function catalogGroups(catalog) {
  const groups=new Map()
  for(const def of catalog || []) {
    const group=def.group || 'Profile'
    if(!groups.has(group)) groups.set(group,[])
    groups.get(group).push(def)
  }
  return groups
}
const records=(facts,id)=>(facts||[]).filter(f=>f.field===id && present(f.value))
export function availableFacts(profile,id) {
  const entries=records(profile.facts,id)
  return entries.length ? entries : records(profile.chartFacts,id)
}
export function mergeProfileFacts(current,incoming) {
  const out=current.map(copy)
  const key=value=>JSON.stringify([].concat(value).map(v=>String(v).trim()).sort())
  for(const fact of incoming) {
    if(!fact || !present(fact.value)) continue
    const same=out.some(row=>row.field===fact.field && key(row.value)===key(fact.value) &&
      JSON.stringify(row.context || '')===JSON.stringify(fact.context || '') && row.source===fact.source)
    if(!same) out.push(copy(fact))
  }
  return out
}
export function profileSections(profile,{onEdit,missingOnly=false}={}) {
  const sections=[]
  for(const [group,defs] of catalogGroups(profile.catalog)) {
    const filled=defs.filter(d=>availableFacts(profile,d.id).length)
    const missing=defs.filter(d=>!availableFacts(profile,d.id).length)
    if(missingOnly && !missing.length) continue
    if(!onEdit && !filled.length) continue
    const body=[]
    if(!missingOnly) for(const def of filled) {
      const facts=availableFacts(profile,def.id),chart=records(profile.chartFacts,def.id)
      const changedChart=chart.filter(c=>!facts.some(f=>JSON.stringify(f.value)===JSON.stringify(c.value)))
      body.push(h('div',{class:'profile-fact', 'data-field':def.id},
        h('div',{class:'section-actions'},h('h3',{},def.label),onEdit && btn('Edit '+def.label,()=>onEdit([def]),'quiet')),
        ['displayName','age','area','income','studentStatus','workSchedule'].includes(def.id) &&
          new Set(facts.map(f=>String(f.value).toLowerCase())).size>1 && h('p',{class:'help'},'Sources give different values. Check the context for each entry.'),
        facts.map(f=>h('div',{class:'fact-value'},h('div',{class:'labels'},h('p',{},displayValue(def,f.value)),badge(sourceName(f.source),f.source==='chart'?'blue':'mint')),factDetails(f))),
        changedChart.map(f=>h('p',{class:'help'},'Chart also records '+displayValue(def,f.value)+'.'))))
    }
    if(onEdit && missing.length) body.push(h('div',{class:'profile-missing'},h('span',{class:'help'},'Missing details'),h('div',{class:'gap-links'},
      missing.map(d=>btn('Add '+d.label,()=>onEdit([d]),'quiet')))))
    sections.push(panel(cardHead(readable(group),onEdit ? filled.length+' of '+defs.length+' fields available' : null,
      onEdit && btn('Edit section',()=>onEdit(defs),'secondary')),body))
  }
  return sections.length?sections: [empty(missingOnly?'All fields have a value':'No saved profile facts',missingOnly?'You can still edit any field.':'The profile will appear here after intake.')]
}

function valueControl(def,value) {
  if(def.type==='select') {
    const options=[['','Unknown'],...(def.options||[]).map(o=>[o.id,o.label])]
    if(present(value)&&!options.some(([id])=>id===value)) options.push([value,String(value)])
    const input=select(options,value??'')
    input.setAttribute('aria-label',def.label)
    return {input,read:()=>input.value || null}
  }
  if(def.type==='number') {
    const input=h('input',{'aria-label':def.label,type:'number',min:def.id==='age'?0:undefined,max:def.id==='age'?125:undefined,step:'1',value:value??''})
    return {input,read:()=>{if(!input.reportValidity())throw new Error('Check '+def.label+'.');return input.value===''?null:input.valueAsNumber}}
  }
  if(def.type==='multi' && def.options?.length) {
    const selected=Array.isArray(value)?value:[value]
    const options=[...def.options,...selected.filter(v=>present(v)&&!def.options.some(o=>o.id===v)).map(id=>({id,label:id}))]
    const boxes=options.map(o=>h('input',{type:'checkbox',value:o.id,checked:selected.includes(o.id)}))
    return {input:h('fieldset',{class:'profile-options'},h('legend',{},def.label),
      boxes.map((box,i)=>h('label',{class:'check'},box,options[i].label))),read:()=>boxes.filter(b=>b.checked).map(b=>b.value),fieldset:true}
  }
  const multiple=def.type==='multi'
  const input=h('textarea',{'aria-label':def.label,rows:2,maxlength:multiple?3000:1000,placeholder:multiple?'One value per line':'Enter a stated value'},Array.isArray(value)?value.join('\n'):value??'')
  return {input,read:()=>multiple?input.value.split(/\n/).map(v=>v.trim()).filter(Boolean):input.value.trim()}
}

export function profileEditor(profile,defs,{save,back,includeContact=false,personal=false}) {
  const controls=[]
  function renderInput(def){
    const saved=records(profile.facts,def.id), base=saved.length?saved:records(profile.chartFacts,def.id)
    const holder=h('div',{class:'stack'})
    function add(original) {
      const value=valueControl(def,original?.value), initialContext=contextText(original?.context)
      const initialValue=JSON.stringify(value.read())
      const context=h('textarea',{rows:2,maxlength:1600},initialContext)
      const metadata=h('details',{class:'fact-detail'},h('summary',{},'Add context'),field('Context for '+def.label,context,
        'Include relevant timing, actions, or uncertainty in your own words.'))
      holder.append(h('div',{class:'stack'},
        value.fieldset?value.input:field(def.label,value.input),
        original && h('small',{},'Current source · '+sourceName(original.source)),
        metadata))
      controls.push(()=>{
        const next=value.read(), changed=JSON.stringify(next)!==initialValue || context.value!==initialContext
        if(!changed) return original && saved.includes(original)?original:null
        if(!present(next)) return null
        return {field:def.id,value:next,context:context.value===initialContext?(original?.context||''):context.value.trim(),source:'patient',
          ...(original?.evidence?{evidence:original.evidence}:{})}
      })
    }
    for(const original of base.length?base:[null]) add(original)
    return h('div',{class:'profile-input'},holder,repeatable.has(def.id)&&btn('Add another entry for '+def.label,()=>add(null),'quiet'))
  }
  const boxes=defs.length===1 ? defs.map(renderInput) : [...catalogGroups(defs)].map(([group,fields])=>
    h('section',{class:'profile-form-group'},h('h3',{},group),fields.map(renderInput)))
  const channel=select([['','No channel selected'],['email','Email'],['sms','SMS'],['call','Phone call']],profile.contact || '')
  const saveButton=btn('Save profile',async()=>{
    const editedIds=new Set(defs.map(d=>d.id))
    const next=profile.facts.filter(f=>!editedIds.has(f.field))
    for(const read of controls){ const fact=read();if(fact)next.push(fact) }
    await save(next,includeContact?(channel.value||null):profile.contact)
  },'primary','check')
  return panel(cardHead(defs.length===1?'Edit '+defs[0].label:'Patient form',personal?'Add information you want in your private profile. Leave unknown fields blank.':'Use fictional information. Leave unknown fields blank.'),h('div',{class:'stack'},boxes,
    includeContact && field('Preferred contact channel',channel,'For simulated outreach.'),
    h('div',{class:'actions tight profile-form-actions'},saveButton,btn('Cancel',back))))
}
