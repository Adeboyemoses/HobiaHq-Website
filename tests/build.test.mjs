import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(ROOT, 'tests/fixtures/export.json');
const META = fs.mkdtempSync(path.join(os.tmpdir(), 'hobia-meta-'));
const run = (args, env = {}) => spawnSync('node', ['build.mjs', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, BUILD_META_DIR: META, ...env } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hobia-build-'));
const read = (d, p) => fs.readFileSync(path.join(d, p), 'utf8');

const out = tmp();
const res = run(['--local', FIXTURE, '--out', out]);

test('builds the fixture export', () => { assert.equal(res.status, 0, res.stderr + res.stdout); });

test('cover article: page, og:image, hero and JSON-LD image', () => {
  const html = read(out, 'insights/built-with-a-cover/index.html');
  assert.match(html, /<h1>Built with a cover image<\/h1>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/hobiahq\.com\/media\/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\.jpg">/);
  assert.match(html, /<meta name="twitter:image" content="https:\/\/hobiahq\.com\/media\/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\.jpg">/);
  assert.match(html, /<img src="\/media\/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\.jpg" alt="A shop counter at dusk" width="1600" height="900" fetchpriority="high"/);
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  const post = ld.flatMap(j => j['@graph'] || [j]).find(n => n['@type'] === 'BlogPosting');
  assert.equal(post.image, 'https://hobiahq.com/media/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg');
  assert.ok(!fs.existsSync(path.join(out, 'assets/og/built-with-a-cover.png')));
});

test('no-cover article keeps the generated share image and has no hero', () => {
  const html = read(out, 'insights/plain-no-cover/index.html');
  assert.match(html, /og:image" content="https:\/\/hobiahq\.com\/assets\/og\/plain-no-cover\.png"/);
  assert.ok(!html.includes('art__cover'));
  assert.ok(!html.includes('fetchpriority'));
  assert.match(html, /index, follow/);
});

test('noindex article: robots meta, canonical override, left out of lists', () => {
  const html = read(out, 'insights/hidden-from-search/index.html');
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/example\.com\/original-post">/);
  assert.ok(fs.existsSync(path.join(out, 'insights/hidden-from-search.md')));
  assert.ok(!read(out, 'sitemap.xml').includes('hidden-from-search'));
  assert.ok(!read(out, 'insights/feed.xml').includes('hidden-from-search'));
  assert.ok(!read(out, 'insights/index.html').includes('hidden-from-search'));
});

test('feed, sitemap, markdown and redirects', () => {
  assert.match(read(out, 'insights/feed.xml'), /built-with-a-cover/);
  assert.match(read(out, 'sitemap.xml'), /https:\/\/hobiahq\.com\/insights\/built-with-a-cover\//);
  assert.match(read(out, 'insights/built-with-a-cover.md'), /^# Built with a cover image/);
  const r = read(out, '_redirects');
  assert.ok(r.split('\n').includes('/blog          /insights/           301'));
  assert.match(r, /^\/insights\/old-name\/ \/insights\/built-with-a-cover\/ 301$/m);
  assert.ok(r.split('\n').every(l => !l.includes('301/insights')));
});

test('generated_at is persisted for the deploy step', () => {
  assert.equal(fs.readFileSync(path.join(META, 'export-generated-at'), 'utf8').trim(), '1796601600000');
});

test('unreachable export URL exits non-zero after 3 attempts', () => {
  const r = run(['--out', tmp()], { EXPORT_URL: 'http://127.0.0.1:9/export', BUILD_TOKEN: 'x', BUILD_RETRY_DELAY_MS: '1' });
  assert.notEqual(r.status, 0);
  assert.equal((r.stderr.match(/attempt \d of 3/g) || []).length, 3);
});

test('invalid exports fail with a clear message', () => {
  const bad = (obj) => { const f = path.join(tmp(), 'bad.json'); fs.writeFileSync(f, JSON.stringify(obj)); return run(['--local', f, '--out', tmp()]); };
  let r = bad({ generated_at: 1, articles: [] });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /redirects/);
  r = bad({ generated_at: 1, articles: [{ slug: 'x', title: 't', date: '2026-01-01' }], redirects: [] });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /description/);
  r = bad({ generated_at: 1, articles: [], redirects: [{ from: '/evil', to: '/insights/x/' }] });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /\/insights\//);
});

test('an empty export builds', () => {
  const f = path.join(tmp(), 'empty.json'); fs.writeFileSync(f, JSON.stringify({ generated_at: 1, articles: [], redirects: [] }));
  const o = tmp(); const r = run(['--local', f, '--out', o]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(read(o, 'insights/index.html'), /first article is on its way/);
});

const good = () => JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const buildWith = (obj, env) => { const f = path.join(tmp(), 'x.json'); fs.writeFileSync(f, JSON.stringify(obj)); return run(['--local', f, '--out', tmp()], env); };
const withCover = (c) => { const x = good(); x.articles[0].cover = c; return x; };
const KEY = fixtureKey();
function fixtureKey() { return good().articles[0].cover.key; }

test('cover fields that could inject markup fail the build', () => {
  for (const c of [{ key: '../x"><script>', alt: 'a', width: 1, height: 1 }, { key: KEY, alt: 'a', width: '1"><i>', height: 1 },
    { key: KEY, alt: 'a', width: 1, height: 20000 }, { key: KEY, alt: 'a', width: 1.5, height: 1 }, { key: KEY, alt: 5, width: 1, height: 1 }]) {
    const r = buildWith(withCover(c)); assert.notEqual(r.status, 0, JSON.stringify(c)); assert.match(r.stderr, /cover/);
  }
});

test('generated_at must be valid and no stale file is left', () => {
  fs.writeFileSync(path.join(META, 'export-generated-at'), '999');
  for (const v of [undefined, 'abc', 0, -5, null]) {
    const x = good(); if (v === undefined) delete x.generated_at; else x.generated_at = v;
    const r = buildWith(x); assert.notEqual(r.status, 0); assert.match(r.stderr, /generated_at/);
    assert.ok(!fs.existsSync(path.join(META, 'export-generated-at')));
  }
});

test('cover markup has no inline style', () => {
  const html = read(out, 'insights/built-with-a-cover/index.html');
  const fig = html.match(/<figure class="art__cover">[\s\S]*?<\/figure>/)[0];
  assert.ok(!fig.includes('style='));
});

test('canonical, date, slug and redirect checks', () => {
  let x = good(); x.articles[0].canonical = 'http://example.com/a'; assert.match(buildWith(x).stderr, /canonical/);
  x = good(); x.articles[0].date = '2026-02-31'; assert.match(buildWith(x).stderr, /date/);
  x = good(); x.articles[0].slug = 'Bad Slug'; assert.match(buildWith(x).stderr, /slug/);
  x = good(); x.redirects.push({ ...x.redirects[0], to: '/insights/plain-no-cover/' }); assert.match(buildWith(x).stderr, /duplicate/);
  x = good(); x.redirects = [{ from: '/insights/plain-no-cover/', to: '/insights/built-with-a-cover/' }]; assert.match(buildWith(x).stderr, /article address/);
});

test('non-numeric retry delay falls back and still fails after 3 attempts', () => {
  const r = run(['--out', tmp()], { EXPORT_URL: 'http://127.0.0.1:9/export', BUILD_RETRY_DELAY_MS: 'abc' });
  assert.notEqual(r.status, 0);
});

test('admin-dist is copied over public/admin, after public/ and next to site.css', () => {
  const admin = tmp();
  fs.writeFileSync(path.join(admin, 'index.html'), '<!doctype html><title>new admin</title>');
  fs.writeFileSync(path.join(admin, 'app.abc123.js'), 'console.log(1)');
  const o = tmp();
  const r = run(['--local', FIXTURE, '--out', o], { ADMIN_DIST_DIR: admin });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(o, 'admin/index.html'), '<!doctype html><title>new admin</title>');
  assert.equal(read(o, 'admin/app.abc123.js'), 'console.log(1)');
  assert.equal(read(o, 'admin/site.css'), fs.readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8'));
});

test('a missing admin-dist does not fail the build', () => {
  const o = tmp();
  const r = run(['--local', FIXTURE, '--out', o], { ADMIN_DIST_DIR: path.join(tmp(), 'absent') });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /admin app is not included/);
  assert.ok(fs.existsSync(path.join(o, 'admin/site.css')));
});

test('an export with zero articles builds a sensible Insights index, feed and sitemap', () => {
  const o = tmp();
  const f = path.join(tmp(), 'empty.json');
  fs.writeFileSync(f, JSON.stringify({ generated_at: 1, articles: [], redirects: [] }));
  const r = run(['--local', f, '--out', o]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(read(o, 'insights/index.html'), /The first article is on its way/);
  assert.match(read(o, 'insights/feed.xml'), /<feed[\s\S]*<\/feed>/);
  assert.doesNotMatch(read(o, 'insights/feed.xml'), /<entry>/);
  assert.match(read(o, 'sitemap.xml'), /<loc>https:\/\/hobiahq\.com\/insights\/<\/loc>/);
});

test('SEO fields set in the admin reach the build (temp export, fixture untouched)', () => {
  const x = good();
  const a = x.articles.find((p) => p.slug === 'plain-no-cover');
  a.noindex = true; a.canonical = 'https://hobiahq.com/elsewhere/';
  const o = tmp(); const f = path.join(tmp(), 'seo.json'); fs.writeFileSync(f, JSON.stringify(x));
  const r = run(['--local', f, '--out', o]);
  assert.equal(r.status, 0, r.stderr);
  const html = read(o, 'insights/plain-no-cover/index.html');
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/hobiahq\.com\/elsewhere\/">/);
  for (const p of ['sitemap.xml', 'insights/feed.xml', 'insights/index.html']) assert.ok(!read(o, p).includes('plain-no-cover'), p);
});

test('C1: anything publishArticle accepts passes the build export check', async () => {
  const { createD1 } = await import('./helpers/d1.mjs');
  const { createArticle, saveArticle } = await import('../shared/articles.js');
  const { publishArticle, buildExport, BlockedError } = await import('../shared/publishing.js');
  const ED = { email: 'ed@hobiahq.com', name: 'Ed', role: 'editor' };
  const env = { DB: createD1() };
  const cover = { key: 'b'.repeat(64) + '.webp', alt: 'a cover', width: 10, height: 10 };
  const base = { date: '2026-12-07', author: 'Ed', tags: [], takeaways: [], body: 'hi', cover, canonical: null, noindex: false };
  // Edge cases: minimal fields, whitespace-only fields, very short and very long text.
  const cases = [
    { title: 'T', description: 'd' }, { title: ' ', description: 'd' }, { title: 'T', description: '  ' }, { title: '', description: '' },
    { title: 'x'.repeat(200), description: 'y'.repeat(400) }, { title: ' padded ', description: ' padded ' }
  ];
  let accepted = 0;
  for (const c of cases) {
    const a = await createArticle(env, ED, { title: 'Case' });
    const s = await saveArticle(env, a.id, { doc: { ...base, ...c }, slug: a.slug, expectedUpdatedAt: a.updated_at, editor: ED, makeVersion: false });
    try { await publishArticle(env, a.id, ED, { expectedUpdatedAt: s.updated_at }); accepted++; } catch (e) { if (!(e instanceof BlockedError)) throw e; }
  }
  assert.equal(accepted, 3, 'the three cases with a real title and summary publish');
  const f = path.join(tmp(), 'published.json'); fs.writeFileSync(f, JSON.stringify(await buildExport(env, new Date())));
  const r = run(['--local', f, '--out', tmp()]);
  assert.equal(r.status, 0, r.stderr);
});

test('C1: a whitespace-only title or summary fails the build with the field name', () => {
  let x = good(); x.articles[0].title = '   '; let r = buildWith(x); assert.notEqual(r.status, 0); assert.match(r.stderr, /"title"/);
  x = good(); x.articles[0].description = ' '; r = buildWith(x); assert.notEqual(r.status, 0); assert.match(r.stderr, /"description"/);
});

test('M2: a renamed article also redirects its Markdown copy', () => {
  const r = read(out, '_redirects').split('\n');
  assert.ok(r.includes('/insights/old-name/ /insights/built-with-a-cover/ 301'));
  assert.ok(r.includes('/insights/old-name.md /insights/built-with-a-cover.md 301'));
  // A redirect whose target has no Markdown copy in this build gets no .md line.
  const x = good(); x.redirects = [{ from: '/insights/gone/', to: '/insights/not-built/' }];
  const o = tmp(); const f = path.join(tmp(), 'r.json'); fs.writeFileSync(f, JSON.stringify(x));
  assert.equal(run(['--local', f, '--out', o]).status, 0);
  const lines = read(o, '_redirects').split('\n');
  assert.ok(lines.includes('/insights/gone/ /insights/not-built/ 301'));
  assert.ok(!lines.some((l) => l.startsWith('/insights/gone.md')));
});
