// Local passage indexing adapted from Roloe src/indexer.mjs; see THIRD-PARTY.md.
const fallback = 'You can paste selected messages or answer the visit questions directly.';
const MAX_JSON = 64 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });
const has = (obj, key) => Object.hasOwn(obj, key);
const sourceError = message => new Error(message + ' ' + fallback);

// A stable, non-secret content fingerprint for client-side locators. Never used for authorization.
export function fingerprint(value) {
  let left = 0x811c9dc5, right = 0x9e3779b9;
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    left = Math.imul(left ^ ch, 0x01000193) >>> 0;
    right = Math.imul(right ^ ch, 0x85ebca6b) >>> 0;
  }
  return left.toString(16).padStart(8, '0') + right.toString(16).padStart(8, '0');
}

export function assertScope(scope) {
  for (const field of ['tenantId','personId','encounterId']) {
    if (typeof scope?.[field] !== 'string' || !/^[\w.-]{1,128}$/.test(scope[field])) throw new Error('Invalid visit scope.');
  }
}
export function sameScope(left, right) {
  return ['tenantId','personId','encounterId'].every(field => left?.[field] && left[field] === right?.[field]);
}
function passage(scope, source, locator, speaker, sourceDate, text) {
  return { tenantId: scope.tenantId, personId: scope.personId, encounterId: scope.encounterId,
    id: 'p-' + fingerprint(JSON.stringify([scope.tenantId,scope.personId,scope.encounterId,source,locator])),
    source, locator, speaker, sourceDate, text, contentVersion: fingerprint(text) };
}

export function directPassages(text,scope) {
  assertScope(scope);
  if (typeof text!=='string' || !text.trim() || text.length>4000) throw new Error('Enter a brief answer, up to 4,000 characters.');
  const value = text.trim();
  return [passage(scope,'Direct answer','answer/'+fingerprint(value),'patient',null,value)];
}
export function chatGPTContextPassages(text,scope) {
  assertScope(scope);
  if (typeof text!=='string' || !text.trim() || text.length>12_000) throw new Error('Select up to 12,000 characters of ChatGPT-provided context.');
  const content = text.trim();
  return [passage(scope,'ChatGPT context','context/'+fingerprint(content),'assistant',null,content)];
}

export const demoScope = Object.freeze({tenantId:'demo-hospital',personId:'demo-p014',encounterId:'demo-v031'});
export function demoPassages(scope = demoScope) {
  assertScope(scope);
  const messages = [
    ['patient',"I've had a headache after waking up for about three days."],
    ['assistant','Consider keeping a sleep and headache diary.'],
    ['patient','I tried going to bed earlier, but the headaches continued.'],
    ['patient','The pharmacy by my home closes before my shift ends.']
  ];
  return messages.map(([speaker,text],i)=>passage(scope,'Synthetic conversation','demo-chat/message-'+(i+1),speaker,'2026-12-01T18:0'+i+':00.000Z',text));
}

export function pastePassages(text, scope, { defaultSpeaker = 'assistant', recognizeSpeakers = true } = {}) {
  assertScope(scope);
  if (!['patient','assistant'].includes(defaultSpeaker)) throw new Error('Select the author of this text.');
  if (typeof text !== 'string' || !text.trim() || text.length > 100_000) throw sourceError('Paste between 1 and 100,000 characters.');
  const blocks = [];
  let lines = [], speaker = defaultSpeaker;
  const flush = () => {
    const body = lines.join('\n').trim();
    if (body) blocks.push({ speaker, body });
    lines = [];
  };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const marker = recognizeSpeakers && /^(patient|user|you|assistant|chatgpt)\s*:\s*(.*)$/i.exec(line);
    if (marker) {
      flush();
      speaker = /^(assistant|chatgpt)$/i.test(marker[1]) ? 'assistant' : 'patient';
      lines.push(marker[2]);
    } else lines.push(line);
  }
  flush();
  if (!blocks.length) throw sourceError('The paste contains no messages.');
  const seen = new Map();
  return blocks.map(({ speaker, body }) => {
    const hash = fingerprint(speaker + '\n' + body);
    const index = (seen.get(hash) || 0) + 1;
    seen.set(hash, index);
    return passage(scope, 'Selected text', 'paste/' + hash + '/' + index, speaker, null, body);
  });
}

const crcTable = Array.from({length:256}, (_,i) => {
  let x = i;
  for (let j = 0; j < 8; j++) x = (x & 1) ? (0xedb88320 ^ (x >>> 1)) : (x >>> 1);
  return x >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const sliceBytes = async (blob,start,end) => new Uint8Array(await blob.slice(start,end).arrayBuffer());

// Read the ZIP directory and only the conversation JSON entries. Images and other account files are never inflated.
async function zipEntries(file) {
  const tailStart = Math.max(0,file.size - 65557);
  const tail = view(await sliceBytes(file,tailStart,file.size));
  let i = tail.byteLength - 22;
  while (i >= 0 && !(tail.getUint32(i,true) === 0x06054b50 && i + 22 + tail.getUint16(i + 20,true) === tail.byteLength)) i--;
  if (i < 0) throw sourceError('The ZIP directory could not be read.');
  const entries = tail.getUint16(i+10,true), size = tail.getUint32(i+12,true), offset = tail.getUint32(i+16,true);
  if (tail.getUint32(i+4,true) !== 0 || entries !== tail.getUint16(i+8,true) || size > 16 * 1024 * 1024 || offset+size > tailStart+i || entries === 65535)
    throw sourceError('This ZIP layout is unsupported.');
  const dir = await sliceBytes(file,offset,offset+size), dv = view(dir), found = [];
  let pos = 0, total = 0;
  for (let entry = 0; entry < entries; entry++) {
    if (pos+46 > dir.length || dv.getUint32(pos,true) !== 0x02014b50) throw sourceError('The ZIP directory is damaged.');
    const nameLen = dv.getUint16(pos+28,true), next = pos + 46 + nameLen + dv.getUint16(pos+30,true) + dv.getUint16(pos+32,true);
    if (next > dir.length) throw sourceError('The ZIP directory is truncated.');
    const name = new TextDecoder().decode(dir.subarray(pos+46,pos+46+nameLen));
    if (/^(?:[^/\\.][^/\\]*\/)?conversations(?:[-_]\d+)?\.json$/i.test(name) && !name.startsWith('__MACOSX/')) {
      const expanded = dv.getUint32(pos+24,true), compressed = dv.getUint32(pos+20,true), method = dv.getUint16(pos+10,true);
      total += expanded;
      if (total > MAX_JSON || compressed > MAX_JSON || ![0,8].includes(method) || (dv.getUint16(pos+8,true) & 1))
        throw sourceError('This archive exceeds the 64 MiB conversation limit or uses unsupported compression or encryption.');
      found.push({name, expanded, compressed, method, crc:dv.getUint32(pos+16,true), offset:dv.getUint32(pos+42,true)});
    }
    pos = next;
  }
  if (!found.length) throw sourceError('The ZIP does not contain recognized conversation JSON.');
  return found.sort((a,b)=> a.name.localeCompare(b.name,'en',{numeric:true}));
}

async function unzipEntry(file,entry) {
  const head = view(await sliceBytes(file,entry.offset,entry.offset+30));
  if (head.byteLength < 30 || head.getUint32(0,true)!==0x04034b50) throw sourceError('The ZIP member is damaged.');
  const start = entry.offset+30+head.getUint16(26,true)+head.getUint16(28,true);
  if (start+entry.compressed>file.size) throw sourceError('The ZIP member is truncated.');
  let stream = file.slice(start,start+entry.compressed).stream();
  if (entry.method === 8) {
    if (typeof DecompressionStream !== 'function') throw sourceError('This browser cannot open compressed exports.');
    stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
  }
  const buffer = new Uint8Array(entry.expanded), reader = stream.getReader();
  let count = 0;
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    if (count+value.length>buffer.length) { await reader.cancel(); throw sourceError('The ZIP member size does not match its directory.'); }
    buffer.set(value,count); count += value.length;
  }
  if (count!==buffer.length || crc32(buffer)!==entry.crc) throw sourceError('The ZIP member failed its integrity check.');
  return decoder.decode(buffer);
}

function parseThreads(json, onUnsupported) {
  let data;
  try { data = JSON.parse(json); } catch { throw sourceError('The conversation JSON could not be read.'); }
  const items = Array.isArray(data) ? data : (data?.mapping ? [data] : data?.conversations);
  if (!Array.isArray(items) || items.length > 100_000) throw sourceError('Unrecognized conversation JSON.');
  const parsed = [];
  for (const raw of items) {
    try { parsed.push(normalizeThread(raw)); }
    catch (error) {
      if (!onUnsupported) throw error;
      onUnsupported();
    }
  }
  return parsed;
}
function normalizeThread(raw) {
    const id = raw?.id || raw?.conversation_id, mapping = raw?.mapping;
    if (typeof id !== 'string' || id.length>160 || !mapping || typeof mapping!=='object' || Array.isArray(mapping)) throw sourceError('The export is missing conversation or branch identifiers.');
    const parents = new Set(Object.values(mapping).map(n=>n?.parent).filter(Boolean));
    const leafIds = Object.keys(mapping).filter(k=>!parents.has(k));
    const active = raw.current_node;
    if (active!=null && (typeof active!=='string' || !has(mapping,active))) throw sourceError('The active conversation branch could not be located.');
    if (!leafIds.length) throw sourceError('This conversation has no readable branch.');
    const ids = [...new Set([...(active ? [active] : []), ...leafIds])];
    return {id,title:String(raw.title || 'Untitled conversation').slice(0,240),
      activeBranchId:active || (leafIds.length===1 ? leafIds[0] : null),
      branches:ids.map((id,i)=>({id,label:id===active?'Active branch':'Branch '+(i+1)})), mapping};
}

export async function readChatGPTFile(file, {onUnsupported} = {}) {
  if (!file || typeof file.slice!=='function' || !Number.isSafeInteger(file.size)) throw sourceError('Choose a ZIP or JSON export.');
  const magic = await sliceBytes(file,0,4);
  let threads = [];
  if (magic[0]===80 && magic[1]===75) {
    const entries = await zipEntries(file);
    for (const entry of entries) threads = threads.concat(parseThreads(await unzipEntry(file,entry), onUnsupported));
  } else {
    if (file.size > MAX_JSON) throw sourceError('This file exceeds the 64 MiB conversation limit.');
    threads = parseThreads(decoder.decode(await file.arrayBuffer()), onUnsupported);
  }
  if (!threads.length && !onUnsupported) throw sourceError('The export contains no conversations.');
  const seen = new Set(), duplicate = new Set();
  for (const thread of threads) {
    if (seen.has(thread.id)) duplicate.add(thread.id);
    seen.add(thread.id);
  }
  if (duplicate.size) {
    if (!onUnsupported) throw sourceError('Two entries claim the same conversation identifier.');
    const first = new Map(), ambiguous = new Set();
    for (const thread of threads) {
      if (!duplicate.has(thread.id)) continue;
      const prior = first.get(thread.id);
      if (!prior) first.set(thread.id,thread);
      else if (prior.activeBranchId!==thread.activeBranchId || JSON.stringify(prior.mapping)!==JSON.stringify(thread.mapping))
        ambiguous.add(thread.id);
    }
    threads = threads.filter(thread => {
      if (!duplicate.has(thread.id) || (first.get(thread.id)===thread && !ambiguous.has(thread.id))) return true;
      onUnsupported();
      return false;
    });
  }
  return threads;
}

function parseTimestamp(time) {
  if (time == null) return null;
  const stamp = typeof time === 'number' ? time * 1000 : (typeof time === 'string' && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(time) ? Date.parse(time) : NaN);
  if (!Number.isFinite(stamp) || isNaN(new Date(stamp).getTime())) throw sourceError('A message has an unrecognized timestamp.');
  return new Date(stamp).toISOString();
}
export function conversationPassages(thread, scope, branchId = thread.activeBranchId) {
  assertScope(scope);
  if (!branchId || !thread.branches.some(b=>b.id===branchId)) throw sourceError('Choose a branch before importing.');
  const path = [], visited = new Set();
  let id = branchId;
  while (id != null) {
    if (typeof id!=='string' || !has(thread.mapping,id) || visited.has(id)) throw sourceError('The selected branch has a missing or circular link.');
    visited.add(id);
    const node = thread.mapping[id], msg = node?.message;
    if (!node || (node.id!=null && node.id!==id)) throw sourceError('A message location could not be verified.');
    if (msg && ['user','assistant'].includes(msg.author?.role) && (!msg.recipient || msg.recipient==='all') && !msg.metadata?.is_visually_hidden_from_conversation && ['text','multimodal_text'].includes(msg.content?.content_type)) {
      const text = (Array.isArray(msg.content.parts) ? msg.content.parts : []).filter(part=>typeof part==='string').join('\n').trim();
      if (text) path.push(passage(scope,'ChatGPT export',thread.id+'/'+id,msg.author.role==='user'?'patient':'assistant',parseTimestamp(msg.create_time),text));
    }
    id = node.parent;
  }
  if (!path.length) throw sourceError('The selected branch has no visible text messages.');
  return path.reverse();
}
