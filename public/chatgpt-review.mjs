import { normalizeDraftFacts, maxProfileBytes } from '../src/intake/profile-draft.mjs';
import { adamDemoId } from '../src/intake/adam-demo.mjs';
import { api } from './ui.mjs';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const maxPlaintextBytes = 1800;
const tagBytes = 16;
const malformed = () => new Error('This review link is incomplete or damaged. Request a new review link in ChatGPT.');
const invalidDraft = () => new Error('The visit draft has an unrecognized format. Request a new review link in ChatGPT.');

function cryptoForReview() {
  if (!globalThis.crypto?.subtle) throw new Error('Open the review link in a browser using HTTPS.');
  return globalThis.crypto.subtle;
}

// Wardlight emits unpadded RFC 4648 base64url. Verify the unused final bits as well as the alphabet.
function decodedLength(value, min, max) {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(max * 4 / 3) ||
      /[^A-Za-z0-9_-]/.test(value)) throw malformed();
  const length = Math.floor(value.length * 3 / 4), remainder = value.length % 4;
  const last = alphabet.indexOf(value.at(-1));
  if (length < min || length > max || remainder === 1 ||
      (remainder === 2 && (last & 15) !== 0) || (remainder === 3 && (last & 3) !== 0)) throw malformed();
  return length;
}

function fromBase64url(value, min, max = min) {
  const bytes = new Uint8Array(decodedLength(value, min, max));
  let bits = 0, buffer = 0, offset = 0;
  for (const char of value) {
    buffer = (buffer << 6) | alphabet.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[offset++] = buffer >> bits;
      buffer &= (1 << bits) - 1;
    }
  }
  return bytes;
}

function hasResponseShape(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    fields.every(field => Object.hasOwn(value, field)) &&
    Object.keys(value).every(field => field === 'ok' || fields.includes(field)) &&
    (!Object.hasOwn(value, 'ok') || value.ok === true);
}

async function decryptStatements(subtle, rawKey, iv, ciphertext, mode) {
  let plaintext;
  try {
    const key = await subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
    plaintext = await subtle.decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, ciphertext);
  } catch {
    throw new Error('The visit draft could not be decrypted. Request a new review link in ChatGPT.');
  }
  let statements;
  try {
    statements = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(plaintext));
  } catch { throw invalidDraft(); }
  if (statements && typeof statements === 'object' && !Array.isArray(statements)) {
    if (statements.mode !== mode || !['demo','personal'].includes(mode)) throw invalidDraft();
    const fixture = statements.fixture;
    if (fixture !== undefined && (mode !== 'demo' || fixture !== adamDemoId)) throw invalidDraft();
    try {
      const facts = normalizeDraftFacts(statements.facts,{fixture});
      return fixture ? {mode,fixture,facts} : {mode,facts};
    }
    catch { throw invalidDraft(); }
  }
  if (mode !== 'demo') throw invalidDraft();
  if (!Array.isArray(statements) || !statements.length || statements.length > 6 ||
      statements.some(text => typeof text !== 'string' || !text.trim() ||
        Array.from(text).length > 220 || /[\u0000-\u001f\u007f]/u.test(text))) throw invalidDraft();
  return statements.map(text => text.trim());
}

export async function openChatGPTReview(code, mode = 'demo') {
  if (typeof code !== 'string' || code.length !== 64 || /[^0-9a-f]/.test(code)) throw malformed();
  const subtle = cryptoForReview();
  const rawKey = Uint8Array.from(code.match(/../g), hex => Number.parseInt(hex, 16));
  const redeemed = await api('chatgpt/redeem', mode === 'personal' ? {code,mode} : {code});
  if (!hasResponseShape(redeemed, ['iv', 'ciphertext'])) throw invalidDraft();
  const iv = fromBase64url(redeemed.iv, 12);
  const ciphertext = fromBase64url(redeemed.ciphertext, tagBytes + 1, maxProfileBytes + tagBytes);
  return decryptStatements(subtle, rawKey, iv, ciphertext, mode);
}

// The legacy URL retains its ciphertext in the fragment. Redeem only the opaque ticket and digest.
export async function openChatGPTDraft(fragment) {
  if (typeof fragment !== 'string' || !fragment.length || fragment.length > 32000) throw malformed();
  const fields = new URLSearchParams(fragment.startsWith('#') ? fragment.slice(1) : fragment);
  if (fields.size !== 3 || !['ticket', 'iv', 'draft'].every(key => fields.has(key))) throw malformed();
  const ticket = fields.get('ticket');
  decodedLength(ticket, 32, 32);
  const iv = fromBase64url(fields.get('iv'), 12);
  const ciphertext = fromBase64url(fields.get('draft'), tagBytes + 1, maxPlaintextBytes + tagBytes);
  const subtle = cryptoForReview();
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv);
  combined.set(ciphertext, iv.length);
  const hash = new Uint8Array(await subtle.digest('SHA-256', combined));
  const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  const redeemed = await api('chatgpt/redeem', {ticket, digest});
  if (!hasResponseShape(redeemed, ['key'])) throw invalidDraft();
  return decryptStatements(subtle, fromBase64url(redeemed.key, 32), iv, ciphertext,'demo');
}
