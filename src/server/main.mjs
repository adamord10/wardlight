import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { route } from './api.mjs';
import { demand, Fault } from './core.mjs';
import { openStore } from './store.mjs';
import { openPostgres } from './postgres.mjs';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const staticRoot = resolve(projectRoot, 'public');
const sourceRoot = resolve(projectRoot, 'src/intake');
const browserModules = new Set(['index.mjs', 'sources.mjs', 'review.mjs', 'brief.mjs', 'auto-search.mjs', 'profile.mjs', 'profile-search.mjs', 'profile-draft.mjs', 'adam-demo.mjs']);
const mime = { '.html':'text/html', '.css':'text/css', '.mjs':'text/javascript', '.js':'text/javascript',
  '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.woff2':'font/woff2', '.json':'application/json' };
const limit = 256 * 1024;
const idFrom = (req) => /(?:^|;\s*)wardlight_demo=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
const secureHeaders = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'microphone=(), camera=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'",
  'Cache-Control': 'no-store',
};

async function readJson(req) {
  demand(req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json', 415, 'Send a JSON request.');
  demand(!(Number(req.headers['content-length']) > limit), 413, 'The request is too large. Share fewer excerpts.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    demand(bytes <= limit, 413, 'The request is too large. Share fewer excerpts.');
    chunks.push(chunk);
  }
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Fault(400, 'The request must be valid JSON.'); }
  demand(parsed && typeof parsed === 'object' && !Array.isArray(parsed), 400, 'Send a JSON object.');
  return parsed;
}

function staticFile(pathname) {
  if (pathname.startsWith('/src/intake/')) {
    const name = pathname.slice(12);
    return browserModules.has(name) ? join(sourceRoot, name) : null;
  }
  const target = resolve(staticRoot, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!target.startsWith(staticRoot + sep) || !Object.hasOwn(mime, extname(target)) ||
    pathname.split('/').some(component => component.startsWith('.'))) return null;
  return target;
}

function sameOrigin(req, configuredOrigin) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const candidate = new URL(origin);
    if (configuredOrigin) return candidate.origin === configuredOrigin;
    return ['http:', 'https:'].includes(candidate.protocol) && candidate.host === req.headers.host;
  } catch { return false; }
}

export function createDemoServer({ file = process.env.DEMO_DB_PATH || join(projectRoot, '.data', 'wardlight.sqlite'),
  databaseUrl = process.env.DATABASE_URL || null, publicOrigin = process.env.PUBLIC_ORIGIN || null } = {}) {
  const store = databaseUrl ? openPostgres(databaseUrl) : openStore(file);
  const origin = publicOrigin ? new URL(publicOrigin).origin : null;
  let lastClean = 0;
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 12_000, maxHeaderSize: 16_384 }, async (req, res) => {
    for (const [header, value] of Object.entries(secureHeaders)) res.setHeader(header, value);
    const json = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith('/api/')) {
        demand(req.method === 'GET' || req.method === 'HEAD', 405, 'Method unavailable.');
        const file = staticFile(decodeURIComponent(url.pathname));
        demand(file && existsSync(file) && statSync(file).isFile(), 404, 'Page unavailable.');
        const type = mime[extname(file)];
        res.writeHead(200, { 'Content-Type': type + (type.startsWith('text/') ? '; charset=utf-8' : '') });
        res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
        return;
      }
      demand(req.method === 'GET' || req.method === 'POST', 405, 'Method unavailable.');
      demand(req.headers['sec-fetch-site'] !== 'cross-site' && sameOrigin(req, origin), 403, 'Open this request from your Wardlight workspace.');
      const body = req.method === 'POST' ? await readJson(req) : {};
      const cookies = [];
      const payload = await store.atomic(async tx => {
        if (Date.now() - lastClean > 60_000) { await tx.clean(); lastClean = Date.now(); }
        return route(tx, req.method, url.pathname, url.searchParams, body, idFrom(req), value => cookies.push(value));
      });
      if (cookies.length) {
        const secure = origin?.startsWith('https:') || req.socket.encrypted || process.env.NODE_ENV === 'production';
        res.setHeader('Set-Cookie', 'wardlight_demo=' + cookies.at(-1) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400' + (secure ? '; Secure' : ''));
      }
      json(200, payload);
    } catch (error) {
      const recognized = error instanceof Fault && Number.isInteger(error.status) && error.status >= 400 && error.status <= 599;
      if (!recognized) console.error('Wardlight request failed.', error.name || 'Error'); // never include body, token or URL
      json(recognized ? error.status : 500, {error: recognized ? error.message : 'The demo could not complete this request.'});
    }
  });
  server.on('close', () => store.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 4173);
  const host = process.env.HOST ?? '0.0.0.0';
  const server = createDemoServer();
  server.listen(port, host, () => console.log('Wardlight synthetic demo listening on port ' + server.address().port));
  const stop = () => server.close(() => process.exit(0));
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
