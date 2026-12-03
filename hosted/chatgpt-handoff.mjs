import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { demand, digest, secret } from '../src/server/core.mjs';

const permitDuration = 10 * 60_000;
const ticketDuration = 5 * 60_000;
const encounterId = 'demo-v031';
const safeProperties = (object, keys) => Object.keys(object).every(key => keys.includes(key));
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const encoder = new TextEncoder();
const sameHex = (a,b) => a.length === b.length && timingSafeEqual(encoder.encode(a),encoder.encode(b));
const name = 'prepare_visit_review';
const statementsSchema = {
  type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', minLength: 1, maxLength: 220 },
  description: 'One to six short, assistant-authored draft statements about the fictional visit that the user asked to review.',
};
export const handoffTool = {
  name, title: 'Prepare a fictional visit for review',
  description: 'After a paired patient enables a one-time handoff in Wardlight, prepare a private review link for this fictional demo. Send only requested visit details. Omit identifying details, clinical records, raw transcripts and unrelated conversation. Patient approval happens in Wardlight before sharing.',
  inputSchema: {
    type: 'object',
    properties: { statements: statementsSchema, synthetic: { type: 'boolean', const: true, description: 'The current task uses a fictional patient and fictional information.' } },
    required: ['synthetic','statements'], additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

async function pairedHandoff(tx, identity) {
  const session = await tx.session();
  demand(session?.role === 'patient' && session.paired, 403, 'Open the fictional visit as the paired patient in Wardlight first.');
  // The scope includes the same authenticated Site principal, workspace and fictional encounter at every step.
  const actorKey = digest(JSON.stringify(['chatgpt-handoff-v1',identity,session.workspace,encounterId]));
  return tx.handoffScope(actorKey);
}

function permitResponse(grant) {
  const expiresAt = new Date(grant.expires).toISOString();
  return grant.version === 2 ? {version:2,resumeCode:grant.resumeCode,expiresAt} : {expiresAt};
}

export async function permitHandoff(tx, identity, origin, options = {}) {
  const version = options.version ?? (options.replace === true ? 2 : 1);
  demand([1,2].includes(version) && safeProperties(options,['version','replace']) &&
    (options.replace === undefined || typeof options.replace === 'boolean'),422,'Choose a supported handoff version.');
  const { current, save } = await pairedHandoff(tx,identity);
  if (current && !options.replace) {
    demand(current.phase === 'permit', 409, 'A review is already prepared. Open it in your Wardlight tab or replace it with a new draft.');
    if (current.version === 2 || version === 1) return permitResponse(current);
  }
  // Upgrading an unused legacy grant preserves its original deadline. Explicit replacement starts a fresh grant.
  const expires = current && !options.replace ? current.expires : Date.now() + permitDuration;
  const grant = {phase:'permit',origin,expires};
  if (version === 2) Object.assign(grant,{version:2,resumeCode:randomBytes(32).toString('hex')});
  await save(grant);
  return permitResponse(grant);
}

function validateStatements(args) {
  demand(args && typeof args === 'object' && !Array.isArray(args) && safeProperties(args,['synthetic','statements']) && args.synthetic === true,
    422,'This tool accepts only fictional visit statements.');
  demand(Array.isArray(args.statements) && args.statements.length >= 1 && args.statements.length <= 6,422,'Send one to six short fictional visit statements.');
  demand(args.statements.every(s => typeof s === 'string' && s.trim().length > 0 && Array.from(s).length <= 220 && !/[\u0000-\u001f\u007f]/u.test(s)),
    422,'Each statement must be one line of up to 220 characters.');
  const plain = new TextEncoder().encode(JSON.stringify(args.statements.map(s => s.trim())));
  demand(plain.byteLength <= 1800,422,'Shorten the fictional draft and try again.');
  return plain;
}

export async function createReviewLink(tx, identity, args) {
  const { current, save } = await pairedHandoff(tx,identity);
  demand(current?.phase !== 'prepared',409,'A draft is ready. Return to your Wardlight tab and open your prepared draft.');
  demand(current?.phase === 'permit', 409,'Enable a new one-time handoff in the paired Wardlight visit first.');
  const plain = validateStatements(args);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const rawKey = current.version === 2 ? Uint8Array.from(current.resumeCode.match(/../g), byte => parseInt(byte,16)) : crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey('raw',rawKey,{name:'AES-GCM'},false,['encrypt']);
  const draft = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,tagLength:128},key,plain));
  const expires = Math.min(current.expires, Date.now() + ticketDuration);
  demand(expires > Date.now(),410,'This handoff expired. Enable a new one in Wardlight.');
  if (current.version === 2) {
    // The prepared envelope replaces the grant in one CAS write. Its decryption key lives in the short link.
    await save({version:2,phase:'prepared',codeHash:digest(current.resumeCode),iv:b64url(iv),ciphertext:b64url(draft),expires});
    const url = new URL('/',current.origin);
    url.searchParams.set('review',current.resumeCode);
    return url.href;
  }
  const ticket = secret();
  const ciphertextDigest = createHash('sha256').update(iv).update(draft).digest('hex');
  await save({phase:'ticket',ticketHash:digest(ticket),ciphertextDigest,key:b64url(rawKey),expires});
  const url = new URL('/?handoff=1',current.origin);
  url.hash = new URLSearchParams({ticket,iv:b64url(iv),draft:b64url(draft)}).toString();
  return url.href;
}

export async function redeemReviewLink(tx, identity, body) {
  const { current, save } = await pairedHandoff(tx,identity);
  if (Object.hasOwn(body,'code')) {
    demand(safeProperties(body,['code']) && typeof body.code === 'string' && /^[0-9a-f]{64}$/.test(body.code),
      422,'A review code must contain 64 lowercase hexadecimal characters.');
    if (current?.version === 2 && current.phase === 'permit' && sameHex(body.code,current.resumeCode)) {
      demand(false,409,'ChatGPT has not prepared this draft yet. Run Wardlight in ChatGPT and try again.');
    }
    demand(current?.phase === 'prepared' && current.version === 2 &&
      sameHex(digest(body.code),current.codeHash),
    410,'This review code expired, was replaced, was used already, or belongs to a different patient.');
    await save(null);
    return {ok:true,iv:current.iv,ciphertext:current.ciphertext};
  }
  demand(typeof body?.ticket === 'string' && /^[A-Za-z0-9_-]{43}$/.test(body.ticket) &&
    typeof body.digest === 'string' && /^[a-f0-9]{64}$/.test(body.digest) && safeProperties(body,['ticket','digest']),
  422,'The review link is incomplete.');
  demand(current?.phase === 'ticket' && current.ticketHash === digest(body.ticket) && current.ciphertextDigest === body.digest,
    410,'This link expired, was used already, or belongs to a different patient.');
  await save(null);
  return {ok:true,key:current.key};
}
