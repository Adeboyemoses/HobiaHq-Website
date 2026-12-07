import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './helpers/d1.mjs';
import { createArticle, getArticle, saveArticle, listVersions, ConflictError, SlugError } from '../shared/articles.js';
import {
  publishArticle, unpublishArticle, restoreVersion, buildExport, markDeployed, dueCount,
  BlockedError, AtError, ScheduleLiveError
} from '../shared/publishing.js';
import { triggerDeploy, queueDeploy } from '../shared/deploy.js';
import { onRequest as middleware } from '../functions/api/admin/_middleware.js';
import { onRequestPost as publishPost } from '../functions/api/admin/articles/[id]/publish.js';
import { onRequestPost as unpublishPost } from '../functions/api/admin/articles/[id]/unpublish.js';
import { onRequestPost as restorePost } from '../functions/api/admin/articles/[id]/restore.js';
import { onRequestGet as exportGet } from '../functions/api/admin/export.js';
import { onRequestPost as deployedPost } from '../functions/api/admin/deployed.js';
import { onRequestGet as dueGet } from '../functions/api/admin/due.js';

const ED = { email: 'ed@hobiahq.com', name: 'Ed', role: 'editor' };
const env0 = (extra = {}) => ({ DB: createD1(), ...extra });
const doc = (over = {}) => ({
  title: 'T', description: 'd', date: '2026-12-07', author: 'Ed', tags: [], takeaways: [], body: 'hi',
  cover: { key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp', alt: 'a cover', width: 10, height: 10 }, canonical: null, noindex: false, ...over
});
const HOUR = 3600_000;

async function ready(env, title = 'A', over = {}) {
  const a = await createArticle(env, ED, { title });
  return saveArticle(env, a.id, { doc: doc({ title, ...over }), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: false });
}
const save = (env, a, over = {}, slug = a.slug) =>
  saveArticle(env, a.id, { doc: { ...a.working, ...over }, slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: false });
const pub = (env, a, opts = {}) => publishArticle(env, a.id, ED, { expectedUpdatedAt: a.updated_at, ...opts });
const redirects = async (env) => (await buildExport(env, new Date())).redirects;

test('publish without a cover is blocked and writes nothing', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'A' });
  await assert.rejects(pub(env, a), (e) => e instanceof BlockedError && e.status === 422 && e.blocking.includes('Add a cover image.'));
  const row = await getArticle(env, a.id);
  assert.equal(row.status, 'draft');
  assert.equal(row.live, null);
  assert.equal((await listVersions(env, a.id)).length, 0);
});

test('publish snapshots working into live with slug and updated; later edits leave live and export alone', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const p = await pub(env, a);
  assert.equal(p.status, 'live');
  assert.equal(typeof p.published_at, 'number');
  assert.equal(p.publish_at, null);
  assert.deepEqual(p.working, a.working, 'working untouched');
  assert.equal(p.live.slug, 'a');
  assert.equal(p.live.title, 'A');
  assert.equal(p.live.updated, new Date().toISOString().slice(0, 10));
  assert.notEqual(p.updated_at, a.updated_at);
  const versions = await listVersions(env, a.id);
  assert.deepEqual(versions.map((v) => v.kind), ['publish']);

  const before = await buildExport(env, new Date());
  assert.equal(typeof before.generated_at, 'number');
  assert.equal(before.articles.length, 1);
  assert.equal(before.articles[0].title, 'A');
  assert.equal(before.articles[0].slug, 'a');

  await save(env, p, { title: 'Half finished' });
  const after = await buildExport(env, new Date());
  assert.deepEqual(after.articles, before.articles);
  assert.equal((await getArticle(env, a.id)).live.title, 'A');
});

test('stale expectedUpdatedAt on publish is a ConflictError', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  await save(env, a, { title: 'B' });
  await assert.rejects(pub(env, a), ConflictError);
  assert.equal((await getArticle(env, a.id)).live, null);
});

test('a stale publish after unpublish cannot resurrect the article', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const p = await pub(env, a);
  await unpublishArticle(env, a.id, ED);
  await assert.rejects(publishArticle(env, a.id, ED, { expectedUpdatedAt: p.updated_at }), ConflictError);
  const row = await getArticle(env, a.id);
  assert.equal(row.status, 'draft');
  assert.equal(row.live, null);
  assert.equal((await listVersions(env, a.id)).length, 1);
});

test('a publish that loses a same-millisecond race to unpublish writes nothing', async () => {
  const env = env0();
  const real = Date.now; Date.now = () => 1_800_000_000_000;
  try {
    let a = await ready(env, 'a');
    a = await pub(env, a);
    a = await save(env, a, {}, 'b');
    const batch = env.DB.batch.bind(env.DB);
    let raced = false;
    env.DB.batch = async (stmts) => {
      if (!raced) { raced = true; env.DB.batch = batch; await unpublishArticle(env, a.id, ED); }
      return batch(stmts);
    };
    await assert.rejects(pub(env, a), ConflictError);
    const row = await getArticle(env, a.id);
    assert.equal(row.status, 'draft');
    assert.equal(row.live, null);
    assert.equal((await listVersions(env, a.id)).length, 1);
    assert.deepEqual(await redirects(env), []);
  } finally { Date.now = real; }
});

test('invalid at is an AtError; a past at publishes now', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  await assert.rejects(pub(env, a, { at: 'next tuesday' }), (e) => e instanceof AtError && e.status === 400);
  const p = await pub(env, a, { at: new Date(Date.now() - HOUR).toISOString() });
  assert.equal(p.status, 'live');
});

test('scheduled article: out of export before publish_at, in after, and markDeployed flips it', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const at = Date.now() + HOUR;
  const s = await pub(env, a, { at: new Date(at).toISOString() });
  assert.equal(s.status, 'scheduled');
  assert.equal(s.publish_at, at);
  assert.equal((await buildExport(env, new Date())).articles.length, 0);
  assert.equal(await dueCount(env, Date.now()), 0);
  assert.equal(await markDeployed(env, Date.now(), Date.now()), 0);
  assert.equal((await getArticle(env, a.id)).status, 'scheduled');

  const later = at + 1000;
  assert.equal((await buildExport(env, new Date(later))).articles.length, 1);
  assert.equal(await dueCount(env, later), 1);
  assert.equal(await markDeployed(env, later, later), 1);
  const row = await getArticle(env, a.id);
  assert.equal(row.status, 'live');
  assert.equal(row.published_at, at);
  assert.equal(await dueCount(env, later), 0);
});

test('markDeployed with asOf does not flip an article that became due after the export was built', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const at = Date.now() + HOUR;
  await pub(env, a, { at: new Date(at).toISOString() });
  const exp = await buildExport(env, new Date(at - 1000));
  assert.equal(exp.articles.length, 0);
  assert.equal(await markDeployed(env, at + 1000, exp.generated_at), 0);
  assert.equal((await getArticle(env, a.id)).status, 'scheduled');
  assert.equal(await markDeployed(env, at + 2000, at + 1500), 1);
});

test('markDeployed deletes expired rate limits, login codes and sessions', async () => {
  const env = env0();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?), (?, 1, ?)').bind('old', now - 1, 'new', now + HOUR),
    env.DB.prepare('INSERT INTO login_codes (email, code_hash, expires_at) VALUES (?, ?, ?), (?, ?, ?)').bind('a@x', 'h', now - 1, 'b@x', 'h', now + HOUR),
    env.DB.prepare('INSERT INTO sessions (token_hash, email, expires_at) VALUES (?, ?, ?), (?, ?, ?)').bind('t1', 'a@x', now - 1, 't2', 'b@x', now + HOUR)
  ]);
  await markDeployed(env, now, now);
  const keys = async (sql) => (await env.DB.prepare(sql).all()).results.map((r) => r.k);
  assert.deepEqual(await keys('SELECT key AS k FROM rate_limits'), ['new']);
  assert.deepEqual(await keys('SELECT email AS k FROM login_codes'), ['b@x']);
  assert.deepEqual(await keys('SELECT token_hash AS k FROM sessions'), ['t2']);
});

test('scheduling an already live article is refused', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const p = await pub(env, a);
  await assert.rejects(pub(env, p, { at: new Date(Date.now() + HOUR).toISOString() }), ScheduleLiveError);
  assert.equal((await getArticle(env, a.id)).status, 'live');

  const b = await ready(env, 'B');
  const at = Date.now() + HOUR;
  const s = await pub(env, b, { at: new Date(at).toISOString() });
  const rescheduleBeforeDue = await publishArticle(env, b.id, ED, { expectedUpdatedAt: s.updated_at, at: new Date(at + HOUR).toISOString() });
  assert.equal(rescheduleBeforeDue.publish_at, at + HOUR, 'a not-yet-due schedule can move');
  await assert.rejects(
    publishArticle(env, b.id, ED, { expectedUpdatedAt: rescheduleBeforeDue.updated_at, at: new Date(at + 5 * HOUR).toISOString() }, at + 2 * HOUR),
    ScheduleLiveError, 'a due (already exported) schedule cannot move later');
});

test('slug changes: A->B redirects, B->C leaves no chain, C->A leaves no loop', async () => {
  const env = env0();
  let a = await ready(env, 'a');
  a = await pub(env, a);
  a = await pub(env, await save(env, a, {}, 'b'));
  assert.deepEqual(await redirects(env), [{ from: '/insights/a/', to: '/insights/b/' }]);
  a = await pub(env, await save(env, a, {}, 'c'));
  assert.deepEqual(await redirects(env), [
    { from: '/insights/a/', to: '/insights/c/' }, { from: '/insights/b/', to: '/insights/c/' }
  ]);
  a = await pub(env, await save(env, a, {}, 'a'));
  assert.deepEqual(await redirects(env), [
    { from: '/insights/b/', to: '/insights/a/' }, { from: '/insights/c/', to: '/insights/a/' }
  ]);
  a = await pub(env, a);
  assert.equal((await redirects(env)).length, 2, 'same slug publishes add nothing');
});

test('a live slug stays taken after the working slug changes; the article itself can take it back', async () => {
  const env = env0();
  let a = await ready(env, 'a');
  a = await pub(env, a);
  a = await save(env, a, {}, 'a-new');
  const other = await createArticle(env, ED, { title: 'a' });
  assert.equal(other.slug, 'a-2', 'uniqueSlug skips the live slug');
  await assert.rejects(save(env, other, {}, 'a'), SlugError);
  const back = await save(env, a, {}, 'a');
  assert.equal(back.slug, 'a');
});

test('unpublish removes the article from export and the redirects pointing at it', async () => {
  const env = env0();
  let a = await ready(env, 'a');
  a = await pub(env, a);
  a = await pub(env, await save(env, a, {}, 'b'));
  const keep = await pub(env, await ready(env, 'k'));
  assert.ok(keep);
  const u = await unpublishArticle(env, a.id, ED);
  assert.equal(u.status, 'draft');
  assert.equal(u.live, null);
  const exp = await buildExport(env, new Date());
  assert.deepEqual(exp.articles.map((x) => x.slug), ['k']);
  assert.deepEqual(exp.redirects, []);
});

test('export sorts newest first and returns live docs', async () => {
  const env = env0();
  await pub(env, await ready(env, 'old', { date: '2025-01-01' }));
  await pub(env, await ready(env, 'new', { date: '2026-06-01' }));
  await ready(env, 'draft-only');
  const exp = await buildExport(env, new Date());
  assert.deepEqual(exp.articles.map((x) => [x.slug, x.date]), [['new', '2026-06-01'], ['old', '2025-01-01']]);
});

test('restoreVersion loads a version into working only', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const p = await pub(env, a);
  const edited = await pub(env, await save(env, p, { title: 'Second' }));
  const first = (await listVersions(env, a.id)).at(-1);
  await assert.rejects(restoreVersion(env, a.id, first.id, ED, a.updated_at), ConflictError);
  const r = await restoreVersion(env, a.id, first.id, ED, edited.updated_at);
  assert.equal(r.working.title, 'A');
  assert.equal(r.live.title, 'Second');
  assert.ok(r.updated_at > edited.updated_at);
  assert.equal(await restoreVersion(env, a.id, 999999, ED, r.updated_at), null);
});

test('triggerDeploy posts workflow_dispatch with the right URL and headers', async () => {
  const calls = [];
  const realFetch = globalThis.fetch, realErr = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args.join(' '));
  try {
    globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(null, { status: 204 }); };
    const env = { GITHUB_REPO: 'hobia/site', GITHUB_DEPLOY_TOKEN: 'secret-token' };
    assert.equal(await triggerDeploy(env), true);
    assert.equal(calls[0].url, 'https://api.github.com/repos/hobia/site/actions/workflows/deploy.yml/dispatches');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer secret-token');
    assert.equal(calls[0].init.headers.Accept, 'application/vnd.github+json');
    assert.equal(calls[0].init.headers['X-GitHub-Api-Version'], '2022-11-28');
    assert.ok(calls[0].init.headers['User-Agent']);
    assert.deepEqual(JSON.parse(calls[0].init.body), { ref: 'main' });

    globalThis.fetch = async () => new Response('nope', { status: 403 });
    assert.equal(await triggerDeploy(env), false);
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.equal(await triggerDeploy(env), false);
    assert.equal(await triggerDeploy({}), false);
    assert.ok(errors.length >= 3);
    assert.ok(errors.every((e) => !e.includes('secret-token')), 'token never logged');
  } finally {
    globalThis.fetch = realFetch; console.error = realErr;
  }
});

// ---- handlers ----

const req = (path, body, method = 'POST') => new Request(`https://hobiahq.com/api/admin/${path}`, {
  method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body)
});

test('export without a bearer token is 401 through the middleware', async () => {
  const env = env0({ BUILD_TOKEN: 'build-secret' });
  const next = async () => exportGet({ env });
  const no = await middleware({ request: new Request('https://hobiahq.com/api/admin/export'), env, data: {}, next });
  assert.equal(no.status, 401);
  const yes = await middleware({
    request: new Request('https://hobiahq.com/api/admin/export', { headers: { Authorization: 'Bearer build-secret' } }), env, data: {}, next
  });
  assert.equal(yes.status, 200);
  const body = await yes.json();
  assert.deepEqual(Object.keys(body).sort(), ['articles', 'generated_at', 'redirects']);
});

test('publish handler: blocked 422, invalid_at 400, conflict 409, deploy skipped/queued/failed', async () => {
  const env = env0();
  const bare = await createArticle(env, ED, { title: 'Bare' });
  const params = { id: bare.id };
  const r422 = await publishPost({ request: req('x', { expectedUpdatedAt: bare.updated_at }), env, data: { editor: ED }, params });
  assert.equal(r422.status, 422);
  const b422 = await r422.json();
  assert.equal(b422.error, 'blocked');
  assert.ok(b422.blocking.length > 0);

  const a = await ready(env, 'A');
  const p2 = { id: a.id };
  const r400 = await publishPost({ request: req('x', { at: 'soon', expectedUpdatedAt: a.updated_at }), env, data: { editor: ED }, params: p2 });
  assert.equal(r400.status, 400);
  assert.equal((await r400.json()).error, 'invalid_at');
  const r409 = await publishPost({ request: req('x', { expectedUpdatedAt: 1 }), env, data: { editor: ED }, params: p2 });
  assert.equal(r409.status, 409);

  const ok = await publishPost({ request: req('x', { expectedUpdatedAt: a.updated_at }), env, data: { editor: ED }, params: p2 });
  assert.equal(ok.status, 200);
  const okBody = await ok.json();
  assert.equal(okBody.deploy, 'skipped');
  assert.equal(okBody.article.status, 'live');

  const realFetch = globalThis.fetch, realErr = console.error;
  console.error = () => {};
  try {
    const denv = { ...env, GITHUB_REPO: 'o/r', GITHUB_DEPLOY_TOKEN: 't' };
    globalThis.fetch = async () => new Response(null, { status: 500 });
    const failed = await unpublishPost({ request: req('x'), env: denv, data: { editor: ED }, params: p2 });
    assert.equal((await failed.json()).deploy, 'failed');

    globalThis.fetch = async () => new Response(null, { status: 204 });
    const waited = [];
    const cur = await getArticle(env, a.id);
    const queued = await publishPost({
      request: req('x', { expectedUpdatedAt: cur.updated_at }), env: denv, data: { editor: ED }, params: p2, waitUntil: (pr) => waited.push(pr)
    });
    assert.equal((await queued.json()).deploy, 'queued');
    // Changed rule (I1): the trigger is awaited in the request (so a failure is reported) and also kept alive with waitUntil.
    assert.equal(waited.length, 1);
    assert.equal(await waited[0], true);
  } finally {
    globalThis.fetch = realFetch; console.error = realErr;
  }

  const missing = await unpublishPost({ request: req('x'), env, data: { editor: ED }, params: { id: 'nope' } });
  assert.equal(missing.status, 404);
});

test('restore handler, deployed and due handlers', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const p = await pub(env, a);
  const v = (await listVersions(env, a.id))[0];
  const r409 = await restorePost({ request: req('x', { versionId: v.id, expectedUpdatedAt: 1 }), env, data: { editor: ED }, params: { id: a.id } });
  assert.equal(r409.status, 409);
  const r404 = await restorePost({ request: req('x', { versionId: 424242, expectedUpdatedAt: p.updated_at }), env, data: { editor: ED }, params: { id: a.id } });
  assert.equal(r404.status, 404);
  const ok = await restorePost({ request: req('x', { versionId: v.id, expectedUpdatedAt: p.updated_at }), env, data: { editor: ED }, params: { id: a.id } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).article.working.title, 'A');

  const due = await dueGet({ env });
  assert.deepEqual(await due.json(), { due: 0 });
  const empty = await deployedPost({ request: new Request('https://hobiahq.com/api/admin/deployed', { method: 'POST' }), env });
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).error, 'asof_required');
  const noAsOf = await deployedPost({ request: req('deployed', {}), env });
  assert.equal(noAsOf.status, 400);
  const withAsOf = await deployedPost({ request: req('deployed', { asOf: Date.now() }), env });
  assert.deepEqual(await withAsOf.json(), { marked: 0 });
  const bad = await deployedPost({ request: req('deployed', { asOf: 'yesterday' }), env });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'asof_required');
});

// ---- fix round 1 ----

test('redirects are exported only to public articles; a never-public old slug makes no redirect', async () => {
  const env = env0();
  const at = Date.now() + HOUR;
  let s = await pub(env, await ready(env, 'sa'), { at: new Date(at).toISOString() });
  s = await pub(env, await save(env, s, {}, 'sb'), { at: new Date(at).toISOString() });
  assert.equal(s.live.slug, 'sb');
  assert.deepEqual((await buildExport(env, new Date())).redirects, []);
  assert.deepEqual((await buildExport(env, new Date(at + 1000))).redirects, [], 'old URL was never public');
  const rows = await env.DB.prepare('SELECT COUNT(*) AS n FROM redirects').first('n');
  assert.equal(rows, 0);

  let l = await pub(env, await ready(env, 'la'));
  l = await pub(env, await save(env, l, {}, 'lb'));
  assert.deepEqual((await buildExport(env, new Date())).redirects, [{ from: '/insights/la/', to: '/insights/lb/' }]);

  // A redirect row pointing at an article that is not in the export is never emitted.
  await env.DB.prepare('INSERT INTO redirects (from_path, to_path) VALUES (?, ?), (?, ?)')
    .bind('/insights/x/', '/insights/sb/', '/insights/y/', '/insights/gone/').run();
  assert.deepEqual((await buildExport(env, new Date())).redirects, [{ from: '/insights/la/', to: '/insights/lb/' }]);
  assert.deepEqual((await buildExport(env, new Date(at + 1000))).redirects.map((r) => r.from), ['/insights/la/', '/insights/x/']);
});

test('unpublishing a draft is a no-op: no token bump, deploy skipped', async () => {
  const env = env0({ GITHUB_REPO: 'o/r', GITHUB_DEPLOY_TOKEN: 't' });
  const a = await ready(env, 'A');
  const u = await unpublishArticle(env, a.id, ED);
  assert.equal(u.updated_at, a.updated_at);
  const realFetch = globalThis.fetch;
  let called = 0;
  globalThis.fetch = async () => { called++; return new Response(null, { status: 204 }); };
  try {
    const res = await unpublishPost({ request: req('x'), env, data: { editor: ED }, params: { id: a.id } });
    const body = await res.json();
    assert.equal(body.deploy, 'skipped');
    assert.equal(body.article.updated_at, a.updated_at);
    assert.equal(called, 0);
  } finally { globalThis.fetch = realFetch; }
});

test('a reschedule that races the article becoming due is a 409 conflict and writes nothing', async () => {
  const env = env0();
  const T = Date.now() - 1000;
  const a = await ready(env, 'A');
  const s = await publishArticle(env, a.id, ED, { expectedUpdatedAt: a.updated_at, at: new Date(T).toISOString() }, T - HOUR);
  assert.equal(s.status, 'scheduled');
  // The request saw a time before T, but by the time it writes the article is due (and may have been exported).
  await assert.rejects(
    publishArticle(env, a.id, ED, { expectedUpdatedAt: s.updated_at, at: new Date(T + 5 * HOUR).toISOString() }, T - 1), ConflictError);
  const row = await getArticle(env, a.id);
  assert.equal(row.publish_at, T);
  assert.equal(row.updated_at, s.updated_at);
  assert.equal((await listVersions(env, a.id)).length, 1);
});

test('published_at is the first public publish and is never overwritten', async () => {
  const env = env0();
  const t0 = Date.now() - 10 * HOUR;
  const a = await ready(env, 'A');
  const p1 = await publishArticle(env, a.id, ED, { expectedUpdatedAt: a.updated_at }, t0);
  assert.equal(p1.published_at, t0);
  const p2 = await publishArticle(env, a.id, ED, { expectedUpdatedAt: p1.updated_at }, t0 + HOUR);
  assert.equal(p2.published_at, t0, 'republish keeps it');
  const u = await unpublishArticle(env, a.id, ED);
  assert.equal(u.published_at, t0, 'unpublish keeps it');
  const s = await pub(env, u, { at: new Date(Date.now() + HOUR).toISOString() });
  assert.equal(s.published_at, t0, 'scheduling keeps it');
  await markDeployed(env, Date.now() + 2 * HOUR, Date.now() + 2 * HOUR);
  assert.equal((await getArticle(env, a.id)).published_at, t0, 'markDeployed keeps it');

  const b = await ready(env, 'B');
  const at = Date.now() + HOUR;
  await pub(env, b, { at: new Date(at).toISOString() });
  assert.equal((await getArticle(env, b.id)).published_at, null);
  await markDeployed(env, at + 1, at + 1);
  assert.equal((await getArticle(env, b.id)).published_at, at, 'first public time of a scheduled article');
});

test('saveArticle: two same-millisecond saves from one token give one win, one 409 and one version', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'A' });
  const real = Date.now; Date.now = () => 1_800_000_000_000;
  try {
    const go = (title) => saveArticle(env, a.id, { doc: doc({ title }), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true });
    const results = await Promise.allSettled([go('one'), go('two')]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const lost = results.find((r) => r.status === 'rejected');
    assert.ok(lost && lost.reason instanceof ConflictError);
    assert.equal((await listVersions(env, a.id)).length, 1);
  } finally { Date.now = real; }
});

// ---- Task 14: the scheduling cron's view, end to end (GET /due -> deploy -> POST /deployed)
const dueNow = async (env) => (await (await dueGet({ env })).json()).due;

test('GET /due returns 0 before the scheduled time and 1 after it', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const at = Date.now() + HOUR;
  await pub(env, a, { at: new Date(at).toISOString() });
  const real = Date.now;
  try {
    assert.equal(await dueNow(env), 0, 'before the time');
    Date.now = () => at - 1;
    assert.equal(await dueNow(env), 0, 'one millisecond before');
    Date.now = () => at + 1000;
    assert.equal(await dueNow(env), 1, 'after the time');
  } finally { Date.now = real; }
});

test('after markDeployed (POST /deployed) GET /due returns 0 again', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const at = Date.now() + HOUR;
  await pub(env, a, { at: new Date(at).toISOString() });
  const real = Date.now;
  try {
    Date.now = () => at + 1000;
    assert.equal(await dueNow(env), 1);
    const exp = await buildExport(env, new Date(Date.now()));
    assert.equal(await markDeployed(env, exp.generated_at, Date.now()), 1);
    assert.equal(await dueNow(env), 0);
    assert.equal((await getArticle(env, a.id)).status, 'live');
  } finally { Date.now = real; }
});

test('scheduling a time in the past publishes immediately and is never due', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const p = await pub(env, a, { at: new Date(Date.now() - HOUR).toISOString() });
  assert.equal(p.status, 'live');
  assert.equal(p.publish_at, null);
  assert.equal(await dueNow(env), 0);
  assert.equal((await buildExport(env, new Date())).articles.length, 1);
});

test('cancelling a schedule (unpublish) returns the article to a draft, off the export and not due', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const at = Date.now() + HOUR;
  const s = await pub(env, a, { at: new Date(at).toISOString() });
  assert.equal(s.status, 'scheduled');
  const d = await unpublishArticle(env, a.id, ED);
  assert.equal(d.status, 'draft');
  assert.equal(d.publish_at, null);
  assert.equal(d.live, null);
  const real = Date.now;
  try {
    Date.now = () => at + HOUR;
    assert.equal(await dueNow(env), 0);
    assert.equal((await buildExport(env, new Date(Date.now()))).articles.length, 0);
  } finally { Date.now = real; }
});

test('restore puts the old doc in working, leaves live unchanged, and a later publish makes it live', async () => {
  const env = env0();
  const a = await ready(env, 'First');
  const p1 = await pub(env, a);                                 // live = First, version 'publish'
  const s2 = await saveArticle(env, a.id, { doc: doc({ title: 'Second' }), slug: a.slug, expectedUpdatedAt: p1.updated_at, editor: ED, makeVersion: true });
  const p2 = await pub(env, s2);                                // live = Second
  const oldest = (await listVersions(env, a.id)).at(-1);          // the first publish: title First
  assert.equal(oldest.kind, 'publish');
  const r = await restoreVersion(env, a.id, oldest.id, ED, p2.updated_at);
  assert.equal(r.working.title, 'First', 'working has the old doc');
  assert.equal(r.live.title, 'Second', 'live is untouched');
  assert.equal(r.status, 'live');
  assert.equal(r.live.slug, p2.live.slug);
  const again = await getArticle(env, a.id);
  assert.equal(again.live.title, 'Second');
  assert.equal((await buildExport(env, new Date())).articles[0].title, 'Second', 'the public export still shows the live copy');
  const p3 = await pub(env, r);
  assert.equal(p3.live.title, 'First', 'a later publish makes the restored doc live');
  assert.equal((await buildExport(env, new Date())).articles[0].title, 'First');
});

test('restore with a stale expectedUpdatedAt gives ConflictError and changes nothing', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const p = await pub(env, a);
  const edited = await save(env, p, { title: 'Newer' });
  const v = (await listVersions(env, a.id))[0];
  const before = await getArticle(env, a.id);
  await assert.rejects(restoreVersion(env, a.id, v.id, ED, p.updated_at), ConflictError);
  const after = await getArticle(env, a.id);
  assert.deepEqual(after, before, 'working, live and token all unchanged');
  assert.equal(after.working.title, 'Newer');
  assert.equal(after.updated_at, edited.updated_at);
});

test('restoring a version of another article is refused (404), and changes nothing', async () => {
  const env = env0();
  const a = await ready(env, 'A');
  const b = await ready(env, 'B');
  const pa = await pub(env, a);
  const pb = await pub(env, b);
  const vOfA = (await listVersions(env, a.id))[0];
  assert.equal(await restoreVersion(env, b.id, vOfA.id, ED, pb.updated_at), null);
  assert.equal((await getArticle(env, b.id)).working.title, 'B');
  assert.equal((await getArticle(env, b.id)).updated_at, pb.updated_at);
  const res = await restorePost({ request: req('x', { versionId: vOfA.id, expectedUpdatedAt: pb.updated_at }), env, data: { editor: ED }, params: { id: b.id } });
  assert.equal(res.status, 404);
  assert.equal((await getArticle(env, a.id)).updated_at, pa.updated_at);
});

test('restore with keepCurrent at exactly 30 versions: the OLDEST version still restores, current text is kept as a newer version', async () => {
  const env = env0();
  let a = await createArticle(env, ED, { title: 'A' });
  for (let i = 0; i < 30; i++) {
    a = await saveArticle(env, a.id, { doc: doc({ title: 'v' + i }), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true });
  }
  a = await save(env, a, { title: 'autosaved only' });           // working differs from the newest version
  const before = await listVersions(env, a.id);
  assert.equal(before.length, 30);
  const oldest = before.at(-1);
  const r = await restoreVersion(env, a.id, oldest.id, ED, a.updated_at, { keepCurrent: true });
  assert.equal(r.working.title, 'v0', 'working == the oldest version doc');
  const after = await listVersions(env, a.id);
  assert.equal(after.length, 30);
  assert.ok(!after.some((v) => v.id === oldest.id), 'the oldest was pruned, after being read');
  assert.equal(after[0].kind, 'manual');
  const kept = await (await import('../shared/articles.js')).getVersion(env, a.id, after[0].id);
  assert.equal(kept.title, 'autosaved only', 'the pre-restore text is the newest version');
});

test('restore with keepCurrent adds no version when the working copy is already the newest version; a stale token writes nothing', async () => {
  const env = env0();
  let a = await createArticle(env, ED, { title: 'A' });
  for (let i = 0; i < 3; i++) a = await saveArticle(env, a.id, { doc: doc({ title: 'v' + i }), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true });
  const vs = await listVersions(env, a.id);
  const r = await restoreVersion(env, a.id, vs.at(-1).id, ED, a.updated_at, { keepCurrent: true });
  assert.equal(r.working.title, 'v0');
  assert.equal((await listVersions(env, a.id)).length, 3, 'no extra version');
  // Now working (v0) differs from the newest (v2): a stale token must not add the version.
  await assert.rejects(restoreVersion(env, a.id, vs[0].id, ED, a.updated_at, { keepCurrent: true }), ConflictError);
  assert.equal((await listVersions(env, a.id)).length, 3);
  assert.equal((await getArticle(env, a.id)).working.title, 'v0');
  // Without a stale token it keeps v0 as a version.
  const r2 = await restoreVersion(env, a.id, vs[0].id, ED, r.updated_at, { keepCurrent: true });
  assert.equal(r2.working.title, 'v2');
  assert.equal((await listVersions(env, a.id)).length, 4);
});

// ---- final fix wave ----

test('C1: an empty title or summary blocks publish and scheduling and writes nothing', async () => {
  const env = env0();
  for (const over of [{ description: '' }, { description: '   ' }, { title: '  ' }]) {
    const a = await ready(env, 'A' + Math.random().toString(36).slice(2, 6), over);
    await assert.rejects(pub(env, a), (e) => e instanceof BlockedError && e.blocking.length > 0, JSON.stringify(over));
    await assert.rejects(pub(env, a, { at: new Date(Date.now() + HOUR).toISOString() }), (e) => e instanceof BlockedError);
    const row = await getArticle(env, a.id);
    assert.equal(row.status, 'draft');
    assert.equal(row.live, null);
  }
  assert.deepEqual((await buildExport(env, new Date())).articles, []);
});

test('I1: queueDeploy awaits the trigger and reports failure even when waitUntil exists', async () => {
  const realFetch = globalThis.fetch, realErr = console.error;
  console.error = () => {};
  const env = { GITHUB_REPO: 'o/r', GITHUB_DEPLOY_TOKEN: 't' };
  const kept = [];
  const ctx = (extra = {}) => ({ env, waitUntil: (p) => kept.push(p), ...extra });
  try {
    globalThis.fetch = async () => new Response(null, { status: 204 });
    assert.equal(await queueDeploy(ctx()), 'queued');
    globalThis.fetch = async () => new Response('Bad credentials', { status: 401 });
    assert.equal(await queueDeploy(ctx()), 'failed', 'revoked or expired token');
    globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
    assert.equal(await queueDeploy(ctx()), 'failed', 'network error');
    globalThis.fetch = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    assert.equal(await queueDeploy(ctx(), { timeoutMs: 5 }), 'failed', 'a hung GitHub call times out');
    assert.equal(await queueDeploy({ env: {} }), 'skipped', 'not configured');
    assert.equal(kept.length, 4, 'every configured trigger is also handed to waitUntil');
  } finally { globalThis.fetch = realFetch; console.error = realErr; }
});

test('I1: publish, schedule and unpublish responses report a failed deploy', async () => {
  const realFetch = globalThis.fetch, realErr = console.error;
  console.error = () => {};
  const env = env0({ GITHUB_REPO: 'o/r', GITHUB_DEPLOY_TOKEN: 't' });
  const waitUntil = () => {};
  globalThis.fetch = async () => new Response(null, { status: 401 });
  try {
    const a = await ready(env, 'A');
    const p = await publishPost({ request: req('x', { expectedUpdatedAt: a.updated_at }), env, data: { editor: ED }, params: { id: a.id }, waitUntil });
    assert.equal((await p.json()).deploy, 'failed');
    const u = await unpublishPost({ request: req('x'), env, data: { editor: ED }, params: { id: a.id }, waitUntil });
    assert.equal((await u.json()).deploy, 'failed');
    const cur = await getArticle(env, a.id);
    const s = await publishPost({ request: req('x', { expectedUpdatedAt: cur.updated_at, at: new Date(Date.now() + HOUR).toISOString() }),
      env, data: { editor: ED }, params: { id: a.id }, waitUntil });
    const sb = await s.json();
    assert.equal(sb.article.status, 'scheduled');
    assert.equal(sb.deploy, 'failed');
  } finally { globalThis.fetch = realFetch; console.error = realErr; }
});

test('M1: scheduling an article at a redirected address keeps the redirect until it is due; the export never shadows a live article', async () => {
  const env = env0();
  let a = await pub(env, await ready(env, 'xa'));
  a = await pub(env, await save(env, a, {}, 'xb'));
  const at = Date.now() + HOUR;
  const b = await ready(env, 'Other');
  const bs = await save(env, b, {}, 'xa');
  await pub(env, bs, { at: new Date(at).toISOString() });
  assert.deepEqual(await redirects(env), [{ from: '/insights/xa/', to: '/insights/xb/' }], 'the old address still redirects while B is not public');
  const later = await buildExport(env, new Date(at + 1000));
  assert.ok(later.articles.some((x) => x.slug === 'xa'));
  assert.deepEqual(later.redirects, [], 'a redirect from a live article address is never exported');
  // Publishing now (not scheduling) at a redirected address removes the redirect row, as before.
  const c = await ready(env, 'Third');
  await pub(env, await save(env, c, {}, 'xz'));
  let d = await pub(env, await ready(env, 'd1'));
  d = await pub(env, await save(env, d, {}, 'd2'));
  const e = await ready(env, 'Fourth');
  await pub(env, await save(env, e, {}, 'd1'));
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM redirects WHERE from_path = ?').bind('/insights/d1/').first('n'), 0);
});
