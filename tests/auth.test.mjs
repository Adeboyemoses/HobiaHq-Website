import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './helpers/d1.mjs';
import {
  ensureSeedEditors,
  requestLoginCode,
  verifyLoginCode,
  getSession,
  destroySession,
  sessionCookie
} from '../shared/auth.js';
import { verifyTurnstile } from '../shared/turnstile.js';
import { onRequestPost as login } from '../functions/api/admin/login.js';
import { onRequestPost as verify } from '../functions/api/admin/verify.js';
import { onRequestPost as logout } from '../functions/api/admin/logout.js';
import { onRequest as middleware } from '../functions/api/admin/_middleware.js';
import { onRequestPost as waitlist } from '../functions/api/waitlist.js';

const LISTED = 'editor@hobiahq.com';
const UNLISTED = 'stranger@example.com';

let mails;
let realFetch;

function makeEnv(extra = {}) {
  return {
    DB: createD1(),
    ADMIN_EMAILS: ` ${LISTED.toUpperCase()} , second@hobiahq.com`,
    ZEPTO_TOKEN: 'tok',
    MAIL_FROM: 'noreply@hobiahq.com',
    BUILD_TOKEN: 'build-secret',
    ...extra
  };
}

beforeEach(() => {
  mails = [];
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('zeptomail')) mails.push(JSON.parse(init.body));
    if (String(url).includes('turnstile')) return Response.json({ success: true });
    return new Response('{}', { status: 200 });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const codeFrom = (mail) => mail.textbody.match(/\b(\d{6})\b/)[1];

async function count(env, table) {
  return env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first('n');
}

function cookieReq(token, init = {}) {
  const headers = new Headers(init.headers || {});
  if (token) headers.set('Cookie', `other=1; hobia_admin=${token}`);
  return new Request(init.url || 'https://hobiahq.com/api/admin/me', { ...init, headers });
}

test('ensureSeedEditors inserts ADMIN_EMAILS as admins, normalised, idempotent', async () => {
  const env = makeEnv();
  await ensureSeedEditors(env);
  await ensureSeedEditors(env);
  const { results } = await env.DB.prepare('SELECT email, name, role FROM editors ORDER BY email').all();
  assert.deepEqual(results, [
    { email: LISTED, name: 'editor', role: 'admin' },
    { email: 'second@hobiahq.com', name: 'second', role: 'admin' }
  ]);
});

test('(a) listed email gets one mail with a 6-digit code that signs in', async () => {
  const env = makeEnv();
  await ensureSeedEditors(env);
  await requestLoginCode(env, `  ${LISTED.toUpperCase()} `, '1.2.3.4');
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to[0].email_address.address, LISTED);
  const code = codeFrom(mails[0]);
  assert.match(code, /^\d{6}$/);
  assert.ok(mails[0].htmlbody.includes(code));

  const row = await env.DB.prepare('SELECT code_hash FROM login_codes WHERE email = ?').bind(LISTED).first();
  assert.ok(row && !row.code_hash.includes(code), 'only a hash is stored');

  const out = await verifyLoginCode(env, LISTED, code);
  assert.equal(out.ok, true);
  assert.match(out.token, /^[0-9a-f]{64}$/);
  const stored = await env.DB.prepare('SELECT token_hash FROM sessions').first('token_hash');
  assert.notEqual(stored, out.token, 'session token stored hashed');

  const editor = await getSession(env, cookieReq(out.token));
  assert.deepEqual(editor, { email: LISTED, name: 'editor', role: 'admin' });

  await destroySession(env, cookieReq(out.token));
  assert.equal(await getSession(env, cookieReq(out.token)), null);
  assert.equal(await getSession(env, cookieReq(null)), null);
});

test('(b) code is single use', async () => {
  const env = makeEnv();
  await ensureSeedEditors(env);
  await requestLoginCode(env, LISTED, 'ip');
  const code = codeFrom(mails[0]);
  assert.equal((await verifyLoginCode(env, LISTED, code)).ok, true);
  assert.deepEqual(await verifyLoginCode(env, LISTED, code), { ok: false });
});

test('(c) five wrong codes kill the code', async () => {
  const env = makeEnv();
  await ensureSeedEditors(env);
  await requestLoginCode(env, LISTED, 'ip');
  const code = codeFrom(mails[0]);
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.deepEqual(await verifyLoginCode(env, LISTED, wrong), { ok: false });
  assert.deepEqual(await verifyLoginCode(env, LISTED, code), { ok: false });
});

test('(d) code older than 10 minutes fails', async () => {
  const env = makeEnv();
  await ensureSeedEditors(env);
  await requestLoginCode(env, LISTED, 'ip');
  const code = codeFrom(mails[0]);
  const exp = await env.DB.prepare('SELECT expires_at FROM login_codes').first('expires_at');
  const now = Date.now();
  assert.ok(exp > now + 9 * 60e3 && exp <= now + 10 * 60e3, 'expires in 10 minutes');
  await env.DB.prepare('UPDATE login_codes SET expires_at = ?').bind(now - 1).run();
  assert.deepEqual(await verifyLoginCode(env, LISTED, code), { ok: false });
});

test('(e) unlisted email: resolves, sends no mail, writes no row', async () => {
  const env = makeEnv();
  await ensureSeedEditors(env);
  const before = await count(env, 'login_codes');
  assert.equal(await requestLoginCode(env, UNLISTED, 'ip'), undefined);
  assert.equal(mails.length, 0);
  assert.equal(await count(env, 'login_codes'), before);
  assert.equal(await count(env, 'editors'), 2);
  assert.equal(await count(env, 'sessions'), 0);
});

test('requestLoginCode logs the code only when ENVIRONMENT is dev', async () => {
  const realLog = console.log;
  const logs = [];
  console.log = (...a) => logs.push(a.join(' '));
  try {
    for (const ENVIRONMENT of [undefined, 'production', 'preview']) {
      const env = makeEnv(ENVIRONMENT ? { ENVIRONMENT } : {});
      await ensureSeedEditors(env);
      await requestLoginCode(env, LISTED, 'ip');
    }
    for (const m of mails) assert.ok(!logs.some((l) => l.includes(codeFrom(m))), 'no code logged');
    const env = makeEnv({ ENVIRONMENT: 'dev' });
    await ensureSeedEditors(env);
    await requestLoginCode(env, LISTED, 'ip');
    assert.ok(logs.some((l) => l.includes(codeFrom(mails.at(-1)))), 'code logged in dev');
  } finally {
    console.log = realLog;
  }
});

function loginReq(email, ip = '9.9.9.9') {
  return new Request('https://hobiahq.com/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip, 'X-Hobia-Admin': '1' },
    body: JSON.stringify({ email, 'cf-turnstile-response': 'tok' })
  });
}

test('(f) login: identical bodies for listed and unlisted, 6th request per IP is 429', async () => {
  const env = makeEnv({ TURNSTILE_SECRET: 's' });
  const pending = [];
  const ctx = (email) => ({ request: loginReq(email), env, data: {}, waitUntil: (p) => pending.push(p) });

  const bodies = [];
  for (let i = 0; i < 5; i++) {
    const res = await login(ctx(i % 2 ? UNLISTED : LISTED));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    bodies.push(await res.text());
  }
  await Promise.all(pending);
  assert.equal(new Set(bodies).size, 1, 'listed and unlisted responses identical');
  assert.equal(mails.length, 3, 'only the listed requests sent mail');

  const sixth = await login(ctx(LISTED));
  assert.equal(sixth.status, 429);
  assert.deepEqual(await sixth.json(), { ok: false, error: 'rate_limited' });

  const other = await login({ request: loginReq(UNLISTED, '8.8.8.8'), env, data: {} });
  assert.equal(other.status, 200, 'other IPs unaffected');
});

test('login verifies Turnstile before anything else', async () => {
  const env = makeEnv({ TURNSTILE_SECRET: 's' });
  globalThis.fetch = async (url) => {
    if (String(url).includes('turnstile')) return Response.json({ success: false });
    mails.push(url);
    return new Response('{}');
  };
  const res = await login({ request: loginReq(LISTED), env, data: {} });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, error: 'challenge_failed' });
  assert.equal(mails.length, 0);
  assert.equal(await count(env, 'rate_limits'), 0);
  assert.equal(await count(env, 'editors'), 0);
});

test('verify handler sets the session cookie', async () => {
  const env = makeEnv();
  await ensureSeedEditors(env);
  await requestLoginCode(env, LISTED, 'ip');
  const req = (code) => new Request('https://hobiahq.com/api/admin/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hobia-Admin': '1' },
    body: JSON.stringify({ email: LISTED, code })
  });
  const bad = await verify({ request: req('abc'), env, data: {} });
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get('Set-Cookie'), null);

  const res = await verify({ request: req(codeFrom(mails[0])), env, data: {} });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('Set-Cookie');
  assert.match(cookie, /^hobia_admin=[0-9a-f]{64}; /);
  assert.deepEqual(cookie.split('; ').slice(1).sort(),
    ['HttpOnly', 'Max-Age=604800', 'Path=/api/admin', 'SameSite=Strict', 'Secure']);
});

test('sessionCookie(null) clears the cookie', () => {
  const c = sessionCookie(null);
  assert.match(c, /^hobia_admin=; /);
  assert.ok(c.includes('Max-Age=0'));
});

test('(g) middleware: 401 without session, 403 without header, bearer only on export', async () => {
  const env = makeEnv();
  const next = async () => new Response('next');
  const run = (path, init = {}, data = {}) =>
    middleware({ request: new Request(`https://hobiahq.com/api/admin/${path}`, init), env, data, next });

  const r401 = await run('me');
  assert.equal(r401.status, 401);
  assert.deepEqual(await r401.json(), { ok: false, error: 'unauthorized' });

  assert.equal(await (await run('config')).text(), 'next');

  await ensureSeedEditors(env);
  await requestLoginCode(env, LISTED, 'ip');
  const { token } = await verifyLoginCode(env, LISTED, codeFrom(mails[0]));
  const withCookie = (extra = {}) => ({ headers: { Cookie: `hobia_admin=${token}`, ...extra } });

  const data = {};
  assert.equal(await (await run('me', withCookie(), data)).text(), 'next');
  assert.deepEqual(data.editor, { email: LISTED, name: 'editor', role: 'admin' });

  const r403 = await run('articles', { method: 'POST', ...withCookie() });
  assert.equal(r403.status, 403);
  assert.deepEqual(await r403.json(), { ok: false, error: 'csrf' });
  assert.equal(await (await run('articles', { method: 'POST', ...withCookie({ 'X-Hobia-Admin': '1' }) })).text(), 'next');

  const loginNoHeader = await run('login', { method: 'POST' });
  assert.equal(loginNoHeader.status, 403);

  const bearer = { headers: { Authorization: 'Bearer build-secret' } };
  assert.equal(await (await run('export', bearer)).text(), 'next');
  assert.equal(await (await run('deployed', { method: 'POST', ...bearer })).text(), 'next');
  // M4: POST /deployed marks scheduled articles live, so only the build token may call it, never a session.
  const sessionDeployed = await run('deployed', { method: 'POST', ...withCookie({ 'X-Hobia-Admin': '1' }) });
  assert.equal(sessionDeployed.status, 401);
  assert.deepEqual(await sessionDeployed.json(), { ok: false, error: 'unauthorized' });
  assert.equal((await run('deployed', { method: 'POST', headers: { Authorization: 'Bearer wrong', 'X-Hobia-Admin': '1' } })).status, 401);
  // export and due still accept a signed-in editor.
  assert.equal(await (await run('export', withCookie())).text(), 'next');
  assert.equal(await (await run('due', withCookie())).text(), 'next');
  assert.equal((await run('me', bearer)).status, 401);
  assert.equal((await run('articles', bearer)).status, 401);
  assert.equal((await run('export', { headers: { Authorization: 'Bearer wrong' } })).status, 401);
  assert.equal((await middleware({
    request: new Request('https://hobiahq.com/api/admin/export', { headers: { Authorization: 'Bearer ' } }),
    env: { ...env, BUILD_TOKEN: '' }, data: {}, next
  })).status, 401, 'empty BUILD_TOKEN never matches');
});

test('(h) verifyTurnstile fails closed when Cloudflare is unreachable', async () => {
  globalThis.fetch = async () => { throw new Error('down'); };
  assert.deepEqual(await verifyTurnstile({ TURNSTILE_SECRET: 's' }, 'tok', '1.1.1.1'),
    { ok: false, error: 'challenge_unavailable' });
  assert.deepEqual(await verifyTurnstile({}, '', null), { ok: true });
  assert.deepEqual(await verifyTurnstile({ TURNSTILE_SECRET: 's' }, '', null),
    { ok: false, error: 'challenge_required' });
});

/* ------------------------------------------------------------------ */
/* Review round 1                                                      */
/* ------------------------------------------------------------------ */

/* Counts every D1 statement prepared (each one runs once in this code). */
function countingDb(db) {
  const counter = { n: 0, sql: [] };
  return {
    counter,
    db: {
      prepare: (sql) => { counter.n++; counter.sql.push(sql.trim().split(/\s+/)[0]); return db.prepare(sql); },
      batch: (stmts) => db.batch(stmts),
      exec: (sql) => db.exec(sql)
    }
  };
}

test('verify: wrong code for listed and unlisted issues the same statements', async () => {
  const env = makeEnv();
  await requestLoginCode(env, LISTED, 'ip');
  const code = codeFrom(mails[0]);
  const wrong = code === '000000' ? '111111' : '000000';

  const listed = countingDb(env.DB);
  assert.deepEqual(await verifyLoginCode({ ...env, DB: listed.db }, LISTED, wrong), { ok: false });
  const unlisted = countingDb(env.DB);
  assert.deepEqual(await verifyLoginCode({ ...env, DB: unlisted.db }, UNLISTED, wrong), { ok: false });
  assert.ok(listed.counter.n > 0);
  assert.deepEqual(unlisted.counter.sql, listed.counter.sql);

  // Expired code: still the same statements, and the row is left alone.
  await env.DB.prepare('UPDATE login_codes SET expires_at = ?').bind(Date.now() - 1).run();
  const expired = countingDb(env.DB);
  assert.deepEqual(await verifyLoginCode({ ...env, DB: expired.db }, LISTED, code), { ok: false });
  assert.deepEqual(expired.counter.sql, listed.counter.sql);
});

test('per-email issuance: 6th request for one address (any IP) sends nothing, same body', async () => {
  const env = makeEnv({ TURNSTILE_SECRET: 's' });
  const bodies = [];
  for (const email of [LISTED, UNLISTED]) {
    for (let i = 0; i < 6; i++) {
      const res = await login({ request: loginReq(email, `10.0.${email.length}.${i}`), env, data: {} });
      assert.equal(res.status, 200);
      bodies.push(await res.text());
    }
  }
  assert.equal(new Set(bodies).size, 1, 'limited and unlimited, listed and unlisted: same body');
  assert.equal(mails.length, 5, 'listed address got 5 mails, not 6');
  const { results } = await env.DB.prepare("SELECT count FROM rate_limits WHERE key LIKE 'issue:%' ORDER BY key").all();
  assert.deepEqual(results.map((r) => r.count), [6, 6], 'counted the same for listed and unlisted');
  const keys = (await env.DB.prepare('SELECT key FROM rate_limits').all()).results.map((r) => r.key).join(' ');
  assert.ok(!keys.includes('@'), 'addresses are hashed in limit keys');
});

test('a re-request never restores attempts', async () => {
  const env = makeEnv();
  await requestLoginCode(env, LISTED, 'ip');
  const first = codeFrom(mails[0]);
  const wrong = (c) => (c === '000000' ? '111111' : '000000');

  // 2 wrong, then a new code: it carries the 2 spent attempts.
  await verifyLoginCode(env, LISTED, wrong(first));
  await verifyLoginCode(env, LISTED, wrong(first));
  await requestLoginCode(env, LISTED, 'ip');
  assert.equal(mails.length, 2);
  assert.equal(await env.DB.prepare('SELECT attempts FROM login_codes').first('attempts'), 2);
  const second = codeFrom(mails[1]);
  for (let i = 0; i < 3; i++) await verifyLoginCode(env, LISTED, wrong(second));

  // 5 spent: a re-request issues nothing and the right code still fails.
  await requestLoginCode(env, LISTED, 'ip');
  assert.equal(mails.length, 2, 'no new code while the dead one is unexpired');
  assert.deepEqual(await verifyLoginCode(env, LISTED, second), { ok: false });

  // After expiry a fresh code with fresh attempts is issued.
  await env.DB.prepare('UPDATE login_codes SET expires_at = ?').bind(Date.now() - 1).run();
  await requestLoginCode(env, LISTED, 'ip');
  assert.equal(mails.length, 3);
  assert.equal(await env.DB.prepare('SELECT attempts FROM login_codes').first('attempts'), 0);
  assert.equal((await verifyLoginCode(env, LISTED, codeFrom(mails[2]))).ok, true);
});

test('no per-email verify lockout: 11+ wrong verifies from many IPs do not block a live code', async () => {
  const env = makeEnv();
  const req = (code, i) => new Request('https://hobiahq.com/api/admin/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `172.16.0.${i}` },
    body: JSON.stringify({ email: LISTED, code })
  });
  for (let i = 0; i < 12; i++) assert.equal((await verify({ request: req('123456', i), env, data: {} })).status, 400);

  await requestLoginCode(env, LISTED, 'ip');
  const code = codeFrom(mails[0]);
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) await verify({ request: req(wrong, 20 + i), env, data: {} });

  const res = await verify({ request: req(code, 99), env, data: {} });
  assert.equal(res.status, 200, 'the 5th attempt on a live code still succeeds');
  assert.match(res.headers.get('Set-Cookie'), /^hobia_admin=[0-9a-f]{64}; /);
  const keys = (await env.DB.prepare('SELECT key FROM rate_limits').all()).results.map((r) => r.key);
  assert.ok(!keys.some((k) => k.startsWith('verify:')), 'no per-email verify counter');
});

test('verify handler: 31st request from one IP in an hour is 429', async () => {
  const env = makeEnv();
  const req = (i) => new Request('https://hobiahq.com/api/admin/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '7.7.7.7' },
    body: JSON.stringify({ email: `p${i}@example.com`, code: '123456' })
  });
  for (let i = 0; i < 30; i++) assert.equal((await verify({ request: req(i), env, data: {} })).status, 400);
  const res = await verify({ request: req(99), env, data: {} });
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { ok: false, error: 'rate_limited' });
});

test('admin login fails closed without TURNSTILE_SECRET unless dev; contact form unchanged', async () => {
  const env = makeEnv();
  const res = await login({ request: loginReq(LISTED), env, data: {} });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, error: 'challenge_unavailable' });
  assert.equal(mails.length, 0);
  assert.equal(await count(env, 'rate_limits'), 0);

  const dev = await login({ request: loginReq(LISTED), env: makeEnv({ ENVIRONMENT: 'dev' }), data: {} });
  assert.equal(dev.status, 200);

  const contact = await waitlist({
    request: new Request('https://hobiahq.com/api/waitlist', { method: 'POST', body: JSON.stringify({ email: 'a@example.com' }) }),
    env: {}
  });
  assert.deepEqual(await contact.json(), { ok: true, queued: true });
});

test('seeding only fills an empty editors table; removed admins stay removed', async () => {
  const env = makeEnv();
  await ensureSeedEditors(env);
  await env.DB.prepare('DELETE FROM editors WHERE email = ?').bind(LISTED).run();
  await env.DB.prepare("INSERT INTO editors (email, name, role, created_at) VALUES ('new@hobiahq.com', 'new', 'editor', 1)").run();
  // A changed ADMIN_EMAILS value defeats any per-isolate cache: only the table decides.
  const again = { ...env, ADMIN_EMAILS: `${env.ADMIN_EMAILS},` };
  await ensureSeedEditors(again);
  await requestLoginCode(again, LISTED, 'ip');
  const { results } = await env.DB.prepare('SELECT email FROM editors ORDER BY email').all();
  assert.deepEqual(results.map((r) => r.email), ['new@hobiahq.com', 'second@hobiahq.com']);
  assert.equal(mails.length, 0);
});

test('logout clears the cookie with no or an expired session, and the middleware lets it through', async () => {
  const env = makeEnv();
  const next = async () => new Response('next');
  const mw = await middleware({
    request: new Request('https://hobiahq.com/api/admin/logout', { method: 'POST', headers: { 'X-Hobia-Admin': '1' } }),
    env, data: {}, next
  });
  assert.equal(await mw.text(), 'next');

  for (const token of [null, 'a'.repeat(64)]) {
    const res = await logout({ request: cookieReq(token, { method: 'POST' }), env, data: {} });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('Set-Cookie'), /^hobia_admin=; .*Max-Age=0/);
    assert.ok(res.headers.get('Set-Cookie').includes('Path=/api/admin'));
  }
});

test('waitlist honeypot still answers queued', async () => {
  const res = await waitlist({ request: new Request('https://hobiahq.com/api/waitlist', { method: 'POST', body: JSON.stringify({ cr_reference: 'x' }) }), env: {} });
  assert.deepEqual(await res.json(), { ok: true, queued: true });
});
