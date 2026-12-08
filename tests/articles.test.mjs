import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './helpers/d1.mjs';
import {
  validateSlug, checklist, validateDoc, createArticle, listArticles, getArticle, saveArticle, deleteArticle,
  listVersions, ConflictError, SlugError, DocError
} from '../shared/articles.js';
import { articleMarkup } from '../shared/article-view.mjs';
import { onRequestPost as previewPost } from '../functions/api/admin/preview.js';
import { onRequestPut as articlePut, onRequestGet as articleGet, onRequestDelete as articleDelete } from '../functions/api/admin/articles/[id].js';
import { onRequestGet as versionsGet } from '../functions/api/admin/articles/[id]/versions.js';
import { onRequestPost as articlesPost, onRequestGet as articlesGet } from '../functions/api/admin/articles/index.js';

const ED = { email: 'ed@hobiahq.com', name: 'Ed', role: 'editor' };
const env0 = () => ({ DB: createD1() });
const goodDoc = (over = {}) => ({
  title: 'T', description: 'd', date: '2026-12-07', author: 'Ed', tags: [], takeaways: [], body: 'hi',
  cover: { key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp', alt: 'a cover', width: 10, height: 10 }, canonical: null, noindex: false, ...over
});

test('validateSlug table', () => {
  for (const bad of ['', 'Has Caps', 'a b', 'a'.repeat(81), 'feed', '-a', 'a--b', 'a-'])
    assert.equal(typeof validateSlug(bad), 'string', JSON.stringify(bad));
  for (const ok of ['x', 'a-b-2', 'a'.repeat(80)]) assert.equal(validateSlug(ok), null);
});

test('createArticle: unique slugs from the same title and defaults', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'X' });
  const b = await createArticle(env, ED, { title: 'X' });
  const c = await createArticle(env, ED, { title: 'X' });
  assert.deepEqual([a.slug, b.slug, c.slug], ['x', 'x-2', 'x-3']);
  assert.equal(a.status, 'draft');
  assert.equal(a.working.author, 'Ed');
  assert.equal(a.working.cover, null);
  assert.equal(a.working.noindex, false);
  assert.match(a.working.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(typeof a.updated_at, 'number');
  assert.ok(Number.isInteger(a.created_at));
  assert.equal((await listArticles(env)).length, 3);
});

test('createArticle falls back to a slug when the title has no letters', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: '!!!' });
  assert.equal(validateSlug(a.slug), null);
});

test('saveArticle: duplicate and invalid slug rejected', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'A' });
  const b = await createArticle(env, ED, { title: 'B' });
  await assert.rejects(saveArticle(env, b.id, { doc: b.working, slug: a.slug, expectedUpdatedAt: b.updated_at, editor: ED, makeVersion: false }), SlugError);
  await assert.rejects(saveArticle(env, b.id, { doc: b.working, slug: 'Bad Slug', expectedUpdatedAt: b.updated_at, editor: ED, makeVersion: false }), SlugError);
  assert.equal((await getArticle(env, b.id)).slug, 'b');
});

test('saveArticle: stale expectedUpdatedAt throws ConflictError and leaves the row unchanged', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'A' });
  const s1 = await saveArticle(env, a.id, { doc: goodDoc({ title: 'one' }), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: false });
  assert.notEqual(s1.updated_at, a.updated_at);
  await assert.rejects(
    saveArticle(env, a.id, { doc: goodDoc({ title: 'two' }), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true }),
    ConflictError);
  const row = await getArticle(env, a.id);
  assert.equal(row.working.title, 'one');
  assert.equal(row.updated_at, s1.updated_at);
  assert.equal((await listVersions(env, a.id)).length, 0);
});

test('rapid saves in one millisecond still get distinct tokens', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'A' });
  let tok = a.updated_at; const seen = new Set([tok]);
  const real = Date.now; Date.now = () => 1_800_000_000_000;
  try {
    for (let i = 0; i < 4; i++) {
      const s = await saveArticle(env, a.id, { doc: goodDoc({ title: 'n' + i }), slug: a.slug, expectedUpdatedAt: tok, editor: ED, makeVersion: false });
      assert.ok(!seen.has(s.updated_at)); seen.add(s.updated_at); tok = s.updated_at;
    }
  } finally { Date.now = real; }
});

test('versions are pruned to 30', async () => {
  const env = env0();
  let a = await createArticle(env, ED, { title: 'A' });
  for (let i = 0; i < 31; i++) {
    a = await saveArticle(env, a.id, { doc: goodDoc({ title: 'v' + i }), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true });
  }
  const v = await listVersions(env, a.id);
  assert.equal(v.length, 30);
  assert.ok(v[0].id > v[29].id); // newest first
});

test('validateDoc rejects cover values that could inject markup', () => {
  const k = goodDoc().cover.key;
  for (const cover of [{ key: '../x"><script>', alt: 'a', width: 1, height: 1 }, { key: k, alt: 'a', width: '1"><i>', height: 1 },
    { key: k, alt: 'a', width: 1, height: 10001 }, { key: k, alt: 'a', width: 0, height: 1 }, { key: k, alt: 'a', width: 1.5, height: 1 }])
    assert.ok(validateDoc(goodDoc({ cover })).length > 0, JSON.stringify(cover));
  assert.deepEqual(validateDoc(goodDoc({ cover: null })), []);
});

test('checklist blocks on missing cover and empty-alt images', () => {
  assert.ok(checklist(goodDoc({ cover: null })).blocking.length);
  assert.ok(checklist(goodDoc({ body: 'x\n\n![](/media/a.webp)\n' })).blocking.length);
  assert.ok(checklist(goodDoc({ cover: { key: 'k', alt: '  ', width: 1, height: 1 } })).blocking.length);
  assert.equal(checklist(goodDoc({ body: '![ok](/media/a.webp)' })).blocking.length, 0);
  const w = checklist(goodDoc({ title: 'x'.repeat(71) })).warnings;
  assert.ok(w.length >= 3); // title, summary length, tags, takeaways
});

test('deleteArticle refuses a live article', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'A' });
  const b = await createArticle(env, ED, { title: 'B' });
  await env.DB.prepare('UPDATE articles SET live = ? WHERE id = ?').bind(JSON.stringify({ ...goodDoc(), slug: 'a', updated: '2026-12-07' }), a.id).run();
  assert.equal(await deleteArticle(env, a.id), false);
  assert.ok(await getArticle(env, a.id));
  assert.equal(await deleteArticle(env, b.id), true);
  assert.equal(await getArticle(env, b.id), null);
});

test('validateDoc enforces shape and limits', () => {
  assert.deepEqual(validateDoc(goodDoc()), []);
  for (const bad of [
    goodDoc({ title: 'x'.repeat(201) }), goodDoc({ description: 'x'.repeat(401) }), goodDoc({ tags: new Array(11).fill('a') }),
    goodDoc({ tags: ['x'.repeat(41)] }), goodDoc({ takeaways: new Array(7).fill('a') }), goodDoc({ takeaways: ['x'.repeat(301)] }),
    goodDoc({ body: 'x'.repeat(200001) }), goodDoc({ canonical: 'http://x.com' }), goodDoc({ canonical: 'javascript:alert(1)' }),
    goodDoc({ date: '12/07/2026' }), goodDoc({ noindex: 'yes' }), goodDoc({ title: 5 }), goodDoc({ cover: { key: 1 } }), null, 'str'
  ]) assert.ok(validateDoc(bad).length > 0, JSON.stringify(bad)?.slice(0, 60));
  assert.deepEqual(validateDoc(goodDoc({ canonical: 'https://example.com/a' })), []);
});

test('articleMarkup / preview never emit script from the body', async () => {
  const html = articleMarkup(goodDoc({ body: 'a\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1))' }), { slug: 's' });
  assert.ok(html.startsWith('<article class="art">'));
  assert.ok(!html.includes('<script'));
  const env = env0();
  const res = await previewPost({ request: new Request('https://x/api/admin/preview', { method: 'POST', body: JSON.stringify({ doc: goodDoc({ body: '<script>x</script>hi' }), slug: 's' }) }), env, data: { editor: ED } });
  assert.equal(res.status, 200);
  const { html: out } = await res.json();
  assert.ok(!out.includes('<script'));
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM articles').first()).n, 0);
  const bad = await previewPost({ request: new Request('https://x', { method: 'POST', body: JSON.stringify({ doc: { title: 1 }, slug: 's' }) }), env, data: { editor: ED } });
  assert.equal(bad.status, 400);
});

test('HTTP: create, save, 400 invalid_doc, 409 conflict, 400 bad slug, delete', async () => {
  const env = env0();
  const mk = (method, body, url = 'https://x/api/admin/articles') => new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const created = await (await articlesPost({ request: mk('POST', { title: 'Hello' }), env, data: { editor: ED } })).json();
  const id = created.article.id;
  assert.equal((await (await articlesGet({ request: mk('GET'), env, data: { editor: ED } })).json()).articles.length, 1);
  const put = (body) => articlePut({ request: mk('PUT', body), env, data: { editor: ED }, params: { id } });
  const ok = await put({ doc: goodDoc(), slug: 'hello', expectedUpdatedAt: created.article.updated_at, makeVersion: true });
  assert.equal(ok.status, 200);
  const saved = (await ok.json()).article;
  const inv = await put({ doc: goodDoc({ title: 7 }), slug: 'hello', expectedUpdatedAt: saved.updated_at });
  assert.equal(inv.status, 400);
  const ib = await inv.json(); assert.equal(ib.error, 'invalid_doc'); assert.ok(Array.isArray(ib.messages));
  const st = await put({ doc: goodDoc(), slug: 'hello', expectedUpdatedAt: created.article.updated_at });
  assert.equal(st.status, 409); assert.equal((await st.json()).error, 'conflict');
  const bs = await put({ doc: goodDoc(), slug: 'No Good', expectedUpdatedAt: saved.updated_at });
  assert.equal(bs.status, 400); assert.equal((await bs.json()).error, 'invalid_slug');
  assert.equal((await articleGet({ request: mk('GET'), env, data: { editor: ED }, params: { id: 'nope' } })).status, 404);
  assert.equal((await articleDelete({ request: mk('DELETE'), env, data: { editor: ED }, params: { id } })).status, 200);
});

test('stale save with makeVersion leaves no version row', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'A' });
  await saveArticle(env, a.id, { doc: goodDoc(), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true });
  await assert.rejects(saveArticle(env, a.id, { doc: goodDoc({ title: 'late' }), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true }), ConflictError);
  assert.equal((await listVersions(env, a.id)).length, 1);
});

test('unknown doc keys are not stored', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'A' });
  const s = await saveArticle(env, a.id, { doc: { ...goodDoc(), junk: 'x'.repeat(5_000_000), cover: { ...goodDoc().cover, extra: 'y'.repeat(1000) } }, slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true });
  assert.equal(s.working.junk, undefined);
  assert.equal(s.working.cover.extra, undefined);
  const raw = await env.DB.prepare('SELECT working FROM articles WHERE id = ?').bind(a.id).first('working');
  assert.ok(raw.length < 5000);
});

test('checklist catches whitespace-only and reference-style empty alt', () => {
  for (const body of ['![ ](/a.webp)', '![   ](/a.webp)', '![][ref]\n\n[ref]: /a.webp', '![ ][ref]\n\n[ref]: /a.webp', '![]()'])
    assert.ok(checklist(goodDoc({ body })).blocking.length, body);
  assert.equal(checklist(goodDoc({ body: '![fine][ref]\n\n[ref]: /a.webp' })).blocking.length, 0);
});

test('createArticle keeps suffixed slugs within 80 characters', async () => {
  const env = env0();
  const title = 'a'.repeat(100);
  const a = await createArticle(env, ED, { title });
  const b = await createArticle(env, ED, { title });
  assert.equal(a.slug.length, 80);
  assert.ok(b.slug.length <= 80);
  assert.equal(validateSlug(b.slug), null);
  assert.notEqual(a.slug, b.slug);
});

test('deleteArticle removes its versions', async () => {
  const env = env0();
  const a = await createArticle(env, ED, { title: 'A' });
  await saveArticle(env, a.id, { doc: goodDoc(), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true });
  assert.equal(await deleteArticle(env, a.id), true);
  assert.equal((await listVersions(env, a.id)).length, 0);
});

test('preview and markup escape a hostile slug', async () => {
  const slug = 'x"><img src=x onerror=alert(1)>';
  assert.ok(!articleMarkup(goodDoc(), { slug }).includes('<img src=x'));
  const res = await previewPost({ request: new Request('https://x', { method: 'POST', body: JSON.stringify({ doc: goodDoc(), slug }) }), env: env0(), data: { editor: ED } });
  const { html } = await res.json();
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('/insights/preview.md'));
});

test('versions endpoint: list is newest first and capped at 30; one version is only served for its own article', async () => {
  const env = env0();
  let a = await createArticle(env, ED, { title: 'A' });
  const b = await createArticle(env, ED, { title: 'B' });
  for (let i = 0; i < 33; i++) {
    a = await saveArticle(env, a.id, { doc: goodDoc({ title: 'v' + i }), slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: true });
  }
  const get = (id, q = '') => versionsGet({ request: new Request(`https://x/api/admin/articles/${id}/versions${q}`), env, params: { id } });
  const list = (await (await get(a.id)).json()).versions;
  assert.equal(list.length, 30);
  assert.deepEqual(list.map((v) => v.id), [...list.map((v) => v.id)].sort((x, y) => y - x), 'newest first');
  assert.deepEqual(Object.keys(list[0]).sort(), ['created_at', 'created_by', 'id', 'kind']);
  const one = await get(a.id, `?version=${list[0].id}`);
  assert.equal((await one.json()).doc.title, 'v32');
  assert.equal((await get(b.id, `?version=${list[0].id}`)).status, 404, 'a version of another article is not served');
  assert.equal((await get(a.id, '?version=abc')).status, 404);
  assert.equal((await get('missing')).status, 404);
});
