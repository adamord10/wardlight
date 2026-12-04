import { Buffer } from 'node:buffer';
import { demand, digest } from '../src/server/core.mjs';
import { normalizeProfileFacts } from '../src/server/profiles.mjs';
import { profileFields } from '../src/intake/profile.mjs';

export function canOpenPersonalProfile(env, identity, email) {
  const owner = env.WARDLIGHT_PERSONAL_OWNER_EMAIL;
  return Boolean(identity && typeof email === 'string' && typeof owner === 'string' && owner.trim() &&
    email.trim().toLowerCase() === owner.trim().toLowerCase() && /^[a-f0-9]{64}$/i.test(env.WARDLIGHT_PROFILE_KEY ?? ''));
}

export async function personalProfile(db, identity, keyHex, method, body) {
  const subject = digest('wardlight-private-profile-v1:' + identity);
  const current = await db.prepare('SELECT version,updated_at,iv,ciphertext FROM wl_private_profiles WHERE subject=?').bind(subject).first();
  const version = current?.version ?? 0;
  const key = await crypto.subtle.importKey('raw', Buffer.from(keyHex,'hex'), 'AES-GCM', false, ['encrypt','decrypt']);
  const additionalData = new TextEncoder().encode(subject);
  const view = (facts,version,updatedAt) => ({id:'self',label:'My private profile',source:'personal',dataKind:'personal',version,updatedAt,
    facts,chartFacts:[],catalog:profileFields,contact:null});
  const readCurrent = async () => {
    if (!current) return [];
    const bytes = await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(current.iv,'base64url'),additionalData},key,Buffer.from(current.ciphertext,'base64url'));
    return JSON.parse(new TextDecoder().decode(bytes));
  };
  if (method === 'GET') return view(await readCurrent(),version,current?.updated_at ?? null);
  demand(!Object.hasOwn(body,'fixture'),422,'A fictional case cannot be saved as a private profile.');
  demand(Number.isSafeInteger(body.expectedVersion) && body.expectedVersion >= 0,422,'A profile version is required.');
  const facts = normalizeProfileFacts(body.facts,[]);
  demand(facts.every(f=>['patient','chatgpt','archive'].includes(f.source)),422,'Use your own stated details or your own ChatGPT context in My private profile.');
  if (body.expectedVersion !== version) {
    if (body.expectedVersion === version-1 && JSON.stringify(facts) === JSON.stringify(await readCurrent())) return view(facts,version,current.updated_at);
    demand(false,409,'Your private profile changed. Reopen it before saving.');
  }
  const updatedAt = new Date().toISOString();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,new TextEncoder().encode(JSON.stringify(facts)));
  const bind = [updatedAt,Buffer.from(iv).toString('base64url'),Buffer.from(ciphertext).toString('base64url')];
  const change = current
    ? db.prepare('UPDATE wl_private_profiles SET updated_at=?,iv=?,ciphertext=?,version=version+1 WHERE subject=? AND version=?').bind(...bind,subject,version)
    : db.prepare('INSERT INTO wl_private_profiles(updated_at,iv,ciphertext,subject,version) VALUES(?,?,?,?,1) ON CONFLICT(subject) DO NOTHING').bind(...bind,subject);
  const result = await change.run();
  demand(result.meta?.changes===1,409,'Your private profile changed. Reopen it before saving.');
  return view(facts,version+1,updatedAt);
}
