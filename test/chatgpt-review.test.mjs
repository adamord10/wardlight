import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { openChatGPTDraft, openChatGPTReview } from '../public/chatgpt-review.mjs';
import { adamDemoFacts, adamDemoId } from '../src/intake/adam-demo.mjs';

const rawKey = Uint8Array.from({length:32}, (_,i) => i);
const iv = Uint8Array.from({length:12}, (_,i) => 220+i);
const encode = bytes => Buffer.from(bytes).toString('base64url');
const code = Buffer.from(rawKey).toString('hex');
const ticket = encode(Uint8Array.from({length:32}, (_,i) => 160+i));
const statements = ['A fictional patient reported morning headaches.', 'Fictional follow-up in 中文.'];

async function envelope(plain, encryptionKey = rawKey) {
  const key = await crypto.subtle.importKey('raw', encryptionKey, 'AES-GCM', false, ['encrypt']);
  const bytes = await crypto.subtle.encrypt({name:'AES-GCM', iv}, key, plain);
  return {ok:true, iv:encode(iv), ciphertext:encode(bytes)};
}

const encodedJson = value => new TextEncoder().encode(JSON.stringify(value));
const fragment = encrypted => new URLSearchParams({ticket, iv:encrypted.iv, draft:encrypted.ciphertext}).toString();
function mockRedeem(t, respond) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request);
    assert.equal(url, '/api/chatgpt/redeem');
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'same-origin');
    return typeof respond === 'function' ? respond(request) : Response.json(respond);
  });
  return calls;
}

test('hex review codes preserve leading zero bytes and redeem only the code', async t => {
  const response = await envelope(encodedJson(statements));
  const calls = mockRedeem(t,response);
  t.mock.method(globalThis, 'atob', () => {throw new Error('Unexpected base64 decoder for this link.');});
  assert.deepEqual(await openChatGPTReview(code), statements);
  assert.deepEqual(calls,[{code}]);
});

test('legacy review links keep ciphertext off the redemption request and verify the digest', async t => {
  const response = await envelope(encodedJson(statements));
  const calls = mockRedeem(t,{ok:true,key:encode(rawKey)});
  assert.deepEqual(await openChatGPTDraft('#'+fragment(response)), statements);
  const digest=createHash('sha256').update(iv).update(Buffer.from(response.ciphertext,'base64url')).digest('hex');
  assert.deepEqual(calls,[{ticket,digest}]);
});

test('invalid action codes are rejected before redemption', async t => {
  const calls = mockRedeem(t,{});
  for (const input of [null, 1, code.toUpperCase(), code.slice(1), code+'0', code+'\n', 'g'.repeat(64), ' '+code.slice(1)]) {
    await assert.rejects(openChatGPTReview(input), /incomplete or damaged/i);
  }
  assert.deepEqual(calls,[]);
});

test('legacy fragments reject duplicates and malformed or noncanonical encodings without exposing decoder errors', async t => {
  const good = await envelope(encodedJson(statements));
  const calls = mockRedeem(t,{});
  const encoded = fragment(good);
  const bad = [null,'',encoded+'&ticket='+ticket,encoded.replace('draft=', 'foreign='),'#'.repeat(32_001)];
  for (const [field,value] of [
    ['ticket',ticket.slice(0,-1)+'B'], ['ticket',ticket+'='], ['iv',good.iv.slice(1)], ['draft','A'.repeat(25)],
    ['draft','A'.repeat(23)+' =='], ['draft','A'.repeat(23)+'%'], ['draft','A'.repeat(23)+'+'], ['draft','A'.repeat(2430)],
  ]) {
    const parts=new URLSearchParams(encoded);
    parts.set(field,value);
    bad.push(parts.toString());
  }
  for (const input of bad) await assert.rejects(openChatGPTDraft(input),/incomplete or damaged/i);
  assert.deepEqual(calls,[]);
});

test('the browser validates the v2 envelope and 96-bit IV before attempting decryption', async t => {
  const good = await envelope(encodedJson(statements));
  let value;
  mockRedeem(t,()=>Response.json(value));
  const malformed=[
    null,[],{...good,ok:false},{...good,extra:1},{iv:null,ciphertext:good.ciphertext},
    {...good,iv:'A'.repeat(15)},{...good,ciphertext:'A'.repeat(21)},
    {...good,ciphertext:'A'.repeat(23)+'='},{...good,ciphertext:'A'.repeat(100000)}
  ];
  for (value of malformed) await assert.rejects(openChatGPTReview(code), /incomplete or damaged|unrecognized format/i);
});

test('damaged ciphertext and a wrong key get a recovery message', async t => {
  const encrypted = await envelope(encodedJson(statements));
  const wrong = Uint8Array.from(rawKey, byte => byte ^ 255);
  const corrupt = Buffer.from(encrypted.ciphertext, 'base64url');
  corrupt[0] ^= 1;
  let response = {...encrypted,ciphertext:encode(corrupt)};
  mockRedeem(t,()=>Response.json(response));
  await assert.rejects(openChatGPTReview(code),/could not be decrypted.*new review link/i);
  response = {ok:true,key:encode(wrong)};
  await assert.rejects(openChatGPTDraft(fragment(encrypted)),/could not be decrypted.*new review link/i);
  response = {ok:true,key:encode(rawKey)+'='};
  await assert.rejects(openChatGPTDraft(fragment(encrypted)),/incomplete or damaged/i);
});

test('both transports enforce statement shape after authenticated decryption', async t => {
  let response;
  mockRedeem(t,request=>Response.json(request.code?response:{ok:true,key:encode(rawKey)}));
  const bad = [
    new Uint8Array([0xff]),new TextEncoder().encode('bad JSON'),
    ...[[],{},[''],['   '],[3],Array(7).fill('abc'),['a'.repeat(221)],['two\nlines']].map(encodedJson)
  ];
  for (const bytes of bad) {
    response = await envelope(bytes);
    await assert.rejects(openChatGPTReview(code), /unrecognized format/i);
    await assert.rejects(openChatGPTDraft(fragment(response)), /unrecognized format/i);
  }
  const unicode = '🟢'.repeat(220);
  response = await envelope(encodedJson([unicode]));
  assert.deepEqual(await openChatGPTReview(code),[unicode]);
});

test('server expiry and pending messages survive the transport and can be retried', async t => {
  const ready = await envelope(encodedJson(statements));
  const outcomes = [
    Response.json({error:'The previous review link expired.'},{status:410}),
    Response.json({error:'The draft is not ready yet.'},{status:409}),
    Response.json(ready)
  ];
  mockRedeem(t,()=>outcomes.shift());
  await assert.rejects(openChatGPTReview(code), /expired/);
  await assert.rejects(openChatGPTReview(code), /not ready/);
  assert.deepEqual(await openChatGPTReview(code),statements);
});

test('structured drafts support detailed context and stay in their selected destination', async t => {
  const facts = Array.from({length:40},(_,i)=>({field:'clinicalNarrative',value:'Detail '+i,context:'Detailed background. '.repeat(20).trim()}));
  const response = await envelope(encodedJson({mode:'personal',facts}));
  const calls = mockRedeem(t,response);
  assert.deepEqual(await openChatGPTReview(code,'personal'),{mode:'personal',facts});
  assert.deepEqual(calls[0],{code,mode:'personal'});
  await assert.rejects(openChatGPTReview(code),/unrecognized format/i);
});

test('the scripted draft retains its source only in the fictional visit', async t => {
  const facts = adamDemoFacts();
  const draft = {mode:'demo',fixture:adamDemoId,facts};
  let response = await envelope(encodedJson(draft));
  mockRedeem(t,()=>Response.json(response));
  assert.deepEqual(await openChatGPTReview(code),draft);
  response = await envelope(encodedJson({...draft,mode:'personal'}));
  await assert.rejects(openChatGPTReview(code,'personal'),/unrecognized format/i);
  response = await envelope(encodedJson({...draft,fixture:'unknown'}));
  await assert.rejects(openChatGPTReview(code),/unrecognized format/i);
});
