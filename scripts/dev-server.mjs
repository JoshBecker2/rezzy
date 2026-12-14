/**
 * LOCAL DEVELOPMENT ONLY. Serves web/ and runs the real API handler against
 * DynamoDB Local (Docker) with a fake sign-in, so the whole app, including
 * Level 0 vs Level 1 behaviour, can be tried in a browser before any AWS deploy.
 *
 *   npm run db:up && npm run dev        ->  http://localhost:8787
 *   HOST=0.0.0.0 npm run dev            ->  reachable from a phone on your Wi-Fi
 *
 * This file is not part of the Lambda bundle and never ships to AWS.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from '../backend/src/api.mjs';
import { createMemoryCognito } from '../backend/src/lib/cognito.mjs';
import { useLocalKey } from '../backend/src/lib/crypto.mjs';
import { createDynamoStore, createMemoryStore, ensureLocalTable } from '../backend/src/lib/db.mjs';
import { addDays, nowIn } from '../backend/src/lib/time.mjs';
import restaurant from '../backend/config/restaurant.json' with { type: 'json' };

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
const WEB = resolve(fileURLToPath(new URL('../web', import.meta.url)));
const ENDPOINT = process.env.DYNAMO_ENDPOINT ?? 'http://127.0.0.1:8000';

useLocalKey(Buffer.alloc(32, 7)); // fixed, non-secret dev key so restarts can still read local data

/* ---------------------------------- data ---------------------------------- */

let store;
try {
  store = await createDynamoStore({ endpoint: ENDPOINT, tableName: 'rezzy-dev' });
  await ensureLocalTable(store);
  console.log(`Using DynamoDB Local at ${ENDPOINT}`);
} catch {
  console.warn(`DynamoDB Local not reachable at ${ENDPOINT} (run "npm run db:up"). Falling back to in-memory storage.`);
  store = createMemoryStore();
}

const DEV_USERS = [
  { id: 'dev-manager', sub: 'dev-manager', email: 'manager@rezzy.test', name: 'Maya', role: 'level0' },
  { id: 'dev-staff', sub: 'dev-staff', email: 'staff@rezzy.test', name: 'Adam', role: 'level1' },
];
const cognito = createMemoryCognito(DEV_USERS);
const api = createApi({ store, cognito, reporter: null });

const claimsFor = (u) => ({ sub: u.sub, email: u.email, name: u.name, 'cognito:groups': `[${u.role}]` });
const makeToken = (u) => `dev.${Buffer.from(JSON.stringify(claimsFor(u))).toString('base64url')}`;
const readToken = (header = '') => {
  const t = header.replace(/^Bearer\s+/i, '');
  if (!t.startsWith('dev.')) return null;
  try {
    return JSON.parse(Buffer.from(t.slice(4), 'base64url').toString());
  } catch {
    return null;
  }
};

async function seedIfEmpty() {
  const today = nowIn(restaurant.timezone).date;
  if ((await store.listRange(today, addDays(today, 365))).length) return;
  const manager = { requestContext: { authorizer: { jwt: { claims: claimsFor(DEV_USERS[0]) } } } };
  const staff = { requestContext: { authorizer: { jwt: { claims: claimsFor(DEV_USERS[1]) } } } };
  const add = (ev, body) => api({ ...ev, routeKey: 'POST /api/reservations', body: JSON.stringify(body) });
  const d = (n) => addDays(today, n);
  await add(manager, { partyName: 'Amanda B', phone: '(716) 635-9500', date: d(1), start: '16:30', tables: ['T10'], size: 12, notes: 'Birthday - cake from home' });
  await add(staff, { partyName: 'Okafor Family', phone: '716-555-0142', date: d(1), start: '19:00', tables: ['T7', 'T8'], size: 14 });
  await add(manager, { partyName: 'Hartwell Retirement', phone: '716-555-0188', date: d(3), start: '18:00', tables: ['T9'], size: 18, notes: 'Two vegetarian, one nut allergy' });
  await add(staff, { partyName: 'Delgado Rehearsal', phone: '716-555-0110', date: d(3), start: '19:00', tables: ['T9'], size: 10, acknowledgeConflict: true });
  console.log('Seeded demo reservations (one deliberate time conflict).');
}
await seedIfEmpty();

/* --------------------------------- server --------------------------------- */

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'", // dev uses the fake sign-in; the deployed policy names the exact Cognito endpoint
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
};

// Turn "/api/reservations/abc" into API Gateway-style { routeKey, pathParameters }.
function matchRoute(method, path) {
  for (const key of api.routeKeys) {
    const [m, template] = key.split(' ');
    if (m !== method) continue;
    const names = [];
    const re = new RegExp(`^${template.replace(/\{(\w+)\}/g, (_, n) => (names.push(n), '([^/]+)'))}$`);
    const hit = re.exec(path);
    if (hit) return { routeKey: key, pathParameters: Object.fromEntries(names.map((n, i) => [n, hit[i + 1]])) };
  }
  return null;
}

const readBody = (req) =>
  new Promise((res, rej) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => res(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rej);
  });

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', ...headers });
  res.end(body);
};

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/config.json') {
      return send(res, 200, JSON.stringify({ devAuth: true }), { 'content-type': 'application/json', 'cache-control': 'no-store' });
    }

    if (url.pathname === '/dev/login' && req.method === 'POST') {
      const { email } = JSON.parse((await readBody(req)) || '{}');
      const u = (await cognito.list()).find((x) => x.email === String(email ?? '').trim().toLowerCase());
      if (!u) return send(res, 401, JSON.stringify({ error: 'Dev users: manager@rezzy.test or staff@rezzy.test (any password)' }), { 'content-type': 'application/json' });
      return send(res, 200, JSON.stringify({ token: makeToken(u) }), { 'content-type': 'application/json', 'cache-control': 'no-store' });
    }

    if (url.pathname.startsWith('/api/')) {
      const route = matchRoute(req.method, url.pathname);
      if (!route) return send(res, 404, JSON.stringify({ error: 'Not found' }), { 'content-type': 'application/json' });
      const claims = readToken(req.headers.authorization);
      const out = await api({
        ...route,
        queryStringParameters: Object.fromEntries(url.searchParams),
        body: ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : undefined,
        // Mirrors what API Gateway's JWT authorizer hands the Lambda; a missing/forged token has no claims.
        requestContext: claims ? { authorizer: { jwt: { claims } } } : {},
      });
      return send(res, out.statusCode, out.body, out.headers);
    }

    // Static files, confined to web/.
    let rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (rel === '' || rel.endsWith('/') || rel.endsWith('\\')) rel = join(rel, 'index.html');
    const file = resolve(WEB, rel);
    if (!file.startsWith(WEB) || !existsSync(file) || !statSync(file).isFile()) {
      return send(res, 404, 'Not found', { 'content-type': 'text/plain' });
    }
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-cache',
    });
    createReadStream(file).pipe(res);
  } catch (err) {
    console.error(err);
    send(res, 500, JSON.stringify({ error: 'Dev server error' }), { 'content-type': 'application/json' });
  }
}).listen(PORT, HOST, () => {
  console.log(`\nRezzy dev server: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log('Sign in as manager@rezzy.test (Level 0) or staff@rezzy.test (Level 1), any password.\n');
});
