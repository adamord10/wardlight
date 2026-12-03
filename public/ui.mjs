export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value)
    else if (key === 'class') el.className = value
    else if (key === 'style') Object.assign(el.style, value)
    else if (key === 'checked' || key === 'disabled' || key === 'selected') el[key] = value
    else el.setAttribute(key, String(value))
  }
  el.append(...children.flat(Infinity).filter(child => child !== undefined && child !== null && child !== false))
  return el
}

const paths = {
  overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  intake:'M9 4H5v17h14V4h-4 M9 3h6v4H9z M8 12h8 M8 16h5',
  brief:'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5',
  panel:'M3 8h18 M3 16h18 M8 5v6 M16 13v6',
  waves:'M3 14h4l3-9 4 15 3-9 2 3h2',
  signals:'M4 20V11 M10 20V6 M16 20v-9 M22 20V3',
  inbox:'M3 15l3-10h12l3 10v5H3z M3 15h5l2 2h4l2-2h5',
  qr:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v4h4v3h-7z',
  help:'M9 9a3 3 0 1 1 5 2c-1 1-2 1-2 3 M12 17h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  lock:'M6 10h12v11H6z M8 10V7a4 4 0 0 1 8 0v3',
  group:'M15 20v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 5a3 3 0 0 1 0 6 M18 14q3 1 3 5',
  check:'M4 12l5 5L20 6',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 6v6l4 2',
  globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M3 12h18 M12 3q8 9 0 18-8-9 0-18',
  menu:'M3 6h18 M3 12h18 M3 18h18',close:'M5 5l14 14 M19 5L5 19',
  hospital:'M3 21h18 M5 21V5h14v16 M9 9h6 M12 6v6 M9 21v-5h6v5',
  plus:'M12 4v16 M4 12h16', pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0z M13 10a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
  leaf:'M3 19c0-9 7-15 18-16 0 11-6 18-15 17 M3 21l12-12',
  message:'M3 4h18v13H9l-5 4v-4H3z M7 9h10 M7 12h6'
}
export function icon(name, size=20) {
  const ns='http://www.w3.org/2000/svg'
  const svg=document.createElementNS(ns,'svg')
  for (const [k,v] of Object.entries({width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.65','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(k,v)
  const p=document.createElementNS(ns,'path')
  p.setAttribute('d',paths[name] || paths.brief)
  svg.append(p)
  return svg
}
export const fmt = n => Number(n ?? 0).toLocaleString('en-US')
export const pct = (a,b) => b ? (100*a/b).toFixed(1)+'%' : '—'
export const badge = (text,tone='') => h('span',{class:'badge '+tone},text)
export const panel = (...children) => h('section',{class:'card'},...children)
export const field = (label,input,help) => h('label',{class:'field'},h('span',{},label),input,help && h('small',{},help))
export const select = (values, current, change) => h('select',{onchange:change},values.map(item => {
  const [value,label]=Array.isArray(item)?item:[item,item]
  return h('option',{value,selected:value===current},label)
}))
export const note = (title,detail) => h('div',{class:'callout'},icon('lock',18),h('div',{},h('strong',{},title),detail && h('p',{},detail)))
export const empty = (title,description) => h('div',{class:'empty'},h('h3',{},title),h('p',{},description))
export const head = (title,description,action) => h('div',{class:'pagehead'},h('div',{},h('h1',{},title),description&&h('p',{},description)),action)
export const cardHead = (title,sub,aside) => h('div',{class:'cardhead'},h('div',{},h('h2',{},title),sub&&h('p',{},sub)),aside)
export const stat = (label,value,caption,symbol) => h('div',{class:'stat'},h('div',{class:'statlabel'},label,symbol&&icon(symbol,18)),h('strong',{},fmt(value)),h('small',{},caption))
export const table = (headers,rows) => h('div',{class:'tablescroll'},h('table',{},h('thead',{},h('tr',{},headers.map(t=>h('th',{scope:'col'},t)))),h('tbody',{},rows.map(row=>h('tr',{},row.map(cell=>h('td',{},cell)))))))
export function toast(message) {
  const area=document.querySelector('#notice')
  area.textContent=message
  area.classList.add('visible')
  clearTimeout(toast.timer)
  toast.timer=setTimeout(()=>area.classList.remove('visible'),4200)
}
export function errorText(err) {return err?.message || 'This action could not be completed.'}
export function btn(label,action,variant='secondary',symbol) {
  const b=h('button',{type:'button',class:'btn '+variant},symbol&&icon(symbol,17),label)
  b.addEventListener('click',async()=>{
    if (b.disabled) return
    b.disabled=true
    try { await action() } catch(err) { toast(errorText(err)) } finally { b.disabled=false }
  })
  return b
}
export async function api(path,body) {
  const res=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)})
  const data=await res.json()
  if (!res.ok) {
    const error=new Error(typeof data.error==='string'?data.error:data.error?.message||data.message||'Request could not be completed.')
    error.status=res.status
    throw error
  }
  return data
}
export async function copyText(value) {
  if(navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(value)
  else {
    const box=h('textarea',{'aria-label':'Copy text'},value)
    document.body.append(box); box.select()
    const ok=document.execCommand('copy'); box.remove()
    if(!ok) throw new Error('Select the displayed text and copy it manually.')
  }
  toast('Copied to clipboard')
}
