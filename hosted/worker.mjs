import { assets } from 'wardlight:public-assets';
import { route } from '../src/server/api.mjs';
import { demand, Fault } from '../src/server/core.mjs';
import { d1Transaction } from './d1.mjs';
import {canOpenPersonalProfile, personalProfile} from './personal-profile.mjs';
import { handleMcp } from './mcp.mjs';
import { permitHandoff, redeemReviewLink } from './chatgpt-handoff.mjs';

const security = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(), camera=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com https://*.openai.com",
};
const json = (value, status = 200) => Response.json(value, { status, headers: security });
async function readBody(request) {
  demand(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json', 415, 'Send a JSON request.');
  const limit = 256 * 1024;
  demand(Number(request.headers.get('content-length') ?? 0) <= limit, 413, 'Share fewer excerpts in this request.');
  const reader = request.body?.getReader();
  demand(reader, 400, 'Send a JSON object.');
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel(); throw new Fault(413, 'Share fewer excerpts in this request.'); }
    text += decoder.decode(value, { stream: true });
  }
  let body;
  try { body = JSON.parse(text + decoder.decode()); } catch { throw new Fault(400, 'The request must be valid JSON.'); }
  demand(body && typeof body === 'object' && !Array.isArray(body), 400, 'Send a JSON object.');
  return body;
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const identity = request.headers.get('oai-authenticated-user-id');
      const allowPersonal = canOpenPersonalProfile(env,identity,request.headers.get('oai-authenticated-user-email'));
      if (url.pathname === '/mcp') {
        demand(request.method === 'POST',405,'Use POST for this endpoint.');
        const body = await readBody(request);
        return json(await handleMcp(body,identity,() => d1Transaction(env.DB,identity),allowPersonal,url.origin));
      }
      if (!url.pathname.startsWith('/api/')) {
        demand(['GET','HEAD'].includes(request.method), 405, 'Method unavailable.');
        const asset = assets[url.pathname === '/' ? '/index.html' : url.pathname];
        demand(Array.isArray(asset), 404, 'Page unavailable.');
        if (!identity && asset[0].startsWith('text/html')) {
          const returnTo = encodeURIComponent(url.pathname + url.search);
          const signIn = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Wardlight — Sign in</title><link rel="stylesheet" href="/styles.css"><main class="standalone"><h1>Wardlight</h1><p>Sign in to open the synthetic hospital demo.</p><a class="btn primary" target="_top" href="/signin-with-chatgpt?return_to=' + returnTo + '">Sign in with ChatGPT</a></main></html>';
          return new Response(request.method === 'HEAD' ? null : signIn, { headers: { ...security, 'Content-Type': 'text/html; charset=utf-8' } });
        }
        return new Response(request.method === 'HEAD' ? null : asset[1], { headers: { ...security, 'Content-Type': asset[0] } });
      }
      demand(['GET','POST'].includes(request.method),405,'Method unavailable.');
      demand(identity,401,'Sign in with ChatGPT to open this demo.');
      const origin = request.headers.get('origin');
      demand(request.headers.get('sec-fetch-site') !== 'cross-site' && (!origin || origin === url.origin),403,'Open this request from the demo.');
      const body = request.method === 'POST' ? await readBody(request) : {};
      if (url.pathname === '/api/personal-profile') {
        demand(allowPersonal,403,'Only the owner can open this private profile.');
        return json(await personalProfile(env.DB,identity,env.WARDLIGHT_PROFILE_KEY,request.method,body));
      }
      const tx = d1Transaction(env.DB, identity);
      if (url.pathname === '/api/chatgpt/permit' || url.pathname === '/api/chatgpt/redeem') {
        demand(request.method === 'POST',405,'Use POST for this operation.');
        const result = url.pathname.endsWith('/permit') ? await permitHandoff(tx,identity,url.origin,body,allowPersonal) : await redeemReviewLink(tx,identity,body,allowPersonal);
        await tx.commit();
        return json(result);
      }
      // Sites authenticates every request. Session cookies from the localhost app play no role here.
      const result = await route(tx, request.method, url.pathname, url.searchParams, body, null, () => {});
      await tx.commit();
      return json(url.pathname === '/api/session' && request.method === 'GET' ? {...result,chatgptHandoff:true,personalProfile:allowPersonal} : result);
    } catch (error) {
      if (error instanceof Fault) return json({ error: error.message }, error.status);
      // Never log submitted text, identity headers or an invitation URL.
      console.error('Wardlight hosted request failed.', error.name ?? 'Error');
      return json({ error: 'The hosted demo could not complete this request.' }, 500);
    }
  },
};
