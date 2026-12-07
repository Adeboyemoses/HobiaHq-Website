import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './helpers/d1.mjs';
import { getSession, sha256Hex } from '../shared/auth.js';
import { onRequestGet, onRequestPost, onRequestDelete, onRequestPut } from '../functions/api/admin/editors.js';
import { createArticle, getArticle } from '../shared/articles.js';

const ADMIN = { email: 'boss@hobiahq.com', name: 'Boss', role: 'admin' };
const EDITOR = { email: 'ed@hobiahq.com', name: 'Ed', role: 'editor' };

async function setup() {
  const env = { DB: createD1() };
  for (const e of [ADMIN, EDITOR]) {
    await env.DB.prepare('INSERT INTO editors (email, name, role, created_at) VALUES (?, ?, ?, ?)')
      .bind(e.email, e.name, e.role, Date.now()).run();
  }
  return env;
}

const post = (env, who, body) => onRequestPost({
  request: new Request('https://hobiahq.com/api/admin/editors', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }), env, data: { editor: who }
});
const del = (env, who, email) => onRequestDelete({
  request: new Request(`https://hobiahq.com/api/admin/editors?email=${encodeURIComponent(email)}`, { method: 'DELETE' }),
  env, data: { editor: who }
});

async function addSession(env, email, token) {
  await env.DB.prepare('INSERT INTO sessions (token_hash, email, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256Hex(token), email, Date.now() + 100000).run();
  return new Request('https://hobiahq.com/api/admin/me', { headers: { Cookie: `hobia_admin=${token}` } });
}

test('GET lists editors for any signed-in editor', async () => {
  const env = await setup();
  const res = await onRequestGet({ request: new Request('https://hobiahq.com/api/admin/editors'), env, data: { editor: EDITOR } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.editors.map((e) => e.email).sort(), [ADMIN.email, EDITOR.email]);
  assert.deepEqual(Object.keys(body.editors[0]).sort(), ['email', 'name', 'role']);
});

test('editor role gets 403 on POST and DELETE', async () => {
  const env = await setup();
  let res = await post(env, EDITOR, { email: 'x@y.com', name: 'X', role: 'editor' });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, error: 'forbidden' });
  res = await del(env, EDITOR, ADMIN.email);
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, error: 'forbidden' });
});

test('admin can add, email normalised; duplicate is 409', async () => {
  const env = await setup();
  let res = await post(env, ADMIN, { email: '  New@Hobiahq.COM ', name: 'New\r\nPerson', role: 'editor' });
  assert.equal(res.status, 200);
  const row = await env.DB.prepare('SELECT * FROM editors WHERE email = ?').bind('new@hobiahq.com').first();
  assert.equal(row.role, 'editor');
  assert.ok(!/[\r\n]/.test(row.name));
  res = await post(env, ADMIN, { email: 'NEW@hobiahq.com', name: 'Again', role: 'admin' });
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { ok: false, error: 'exists' });
});

test('POST validates email, name and role', async () => {
  const env = await setup();
  for (const body of [
    { email: 'nope', name: 'A', role: 'editor' },
    { email: 'a@b.com', name: '', role: 'editor' },
    { email: 'a@b.com', name: 'x'.repeat(121), role: 'editor' },
    { email: 'a@b.com', name: 'A', role: 'owner' }
  ]) {
    assert.equal((await post(env, ADMIN, body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
});

test('cannot delete self; cannot delete the last admin', async () => {
  const env = await setup();
  let res = await del(env, ADMIN, ADMIN.email.toUpperCase());
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'cannot_remove_self');

  const other = { email: 'ed@hobiahq.com', name: 'Ed', role: 'admin' };
  await env.DB.prepare("UPDATE editors SET role = 'admin' WHERE email = ?").bind(EDITOR.email).run();
  // two admins: removing the other is fine, then the sole remaining admin cannot be removed
  assert.equal((await del(env, ADMIN, other.email)).status, 200);
  res = await del(env, { ...other }, ADMIN.email);
  // other was removed; sole admin left is ADMIN, acting as a stale 'other' session
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'last_admin');
});

test('missing editor is 404', async () => {
  const env = await setup();
  assert.equal((await del(env, ADMIN, 'ghost@hobiahq.com')).status, 404);
});

test('removed editor session stops working', async () => {
  const env = await setup();
  const req = await addSession(env, EDITOR.email, 'ab'.repeat(32));
  assert.ok(await getSession(env, req));
  assert.equal((await del(env, ADMIN, EDITOR.email)).status, 200);
  assert.equal(await getSession(env, req), null);
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM sessions WHERE email = ?').bind(EDITOR.email).first('n'), 0);
});

const put = (env, who, body) => onRequestPut({
  request: new Request('https://hobiahq.com/api/admin/editors', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }), env, data: { editor: who }
});

test('I5: admin can rename an editor (including themselves); the session and new articles use the new name', async () => {
  const env = await setup();
  const before = await createArticle(env, EDITOR, { title: 'Old byline' });
  const res = await put(env, ADMIN, { email: ' ED@hobiahq.com ', name: '  Edwina\nOkafor ' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, editor: { email: EDITOR.email, name: 'Edwina Okafor', role: 'editor' } });
  const me = await getSession(env, await addSession(env, EDITOR.email, 'cd'.repeat(32)));
  assert.equal(me.name, 'Edwina Okafor');
  // The byline is stored in each article: a rename never rewrites existing articles.
  assert.equal((await getArticle(env, before.id)).working.author, 'Ed');
  assert.equal((await createArticle(env, me, { title: 'New byline' })).working.author, 'Edwina Okafor');
  assert.equal((await put(env, ADMIN, { email: ADMIN.email, name: 'Ada Boss' })).status, 200, 'an admin can rename themselves');
  const { editors } = await (await onRequestGet({ env })).json();
  assert.equal(editors.find((e) => e.email === ADMIN.email).name, 'Ada Boss');
  assert.equal(editors.find((e) => e.email === ADMIN.email).role, 'admin', 'role unchanged');
});

test('I5: rename is admin only, validates the name, 404 for an unknown address; POST still answers 409 for an existing one', async () => {
  const env = await setup();
  assert.equal((await put(env, EDITOR, { email: EDITOR.email, name: 'Me' })).status, 403);
  for (const name of ['', '   ', 'x'.repeat(121), undefined]) {
    const r = await put(env, ADMIN, { email: EDITOR.email, name });
    assert.equal(r.status, 400, JSON.stringify(name));
    assert.equal((await r.json()).error, 'invalid_name');
  }
  const missing = await put(env, ADMIN, { email: 'nobody@hobiahq.com', name: 'Nobody' });
  assert.equal(missing.status, 404);
  assert.equal((await put(env, ADMIN, { email: 'not-an-email', name: 'X' })).status, 400);
  const dup = await post(env, ADMIN, { email: EDITOR.email, name: 'Other', role: 'admin' });
  assert.equal(dup.status, 409);
  const row = await env.DB.prepare('SELECT name, role FROM editors WHERE email = ?').bind(EDITOR.email).first();
  assert.deepEqual({ ...row }, { name: 'Ed', role: 'editor' }, 'the add form never renames or changes a role');
});
