import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(ROOT, 'tests/fixtures/export.json');
const run = (args, env = {}) => spawnSync('node', ['build.mjs', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hobia-build-'));
const read = (d, p) => fs.readFileSync(path.join(d, p), 'utf8');

const out = tmp();
const res = run(['--local', FIXTURE, '--out', out]);

test('builds the fixture export', () => { assert.equal(res.status, 0, res.stderr + res.stdout); });

test('cover article: page, og:image, hero and JSON-LD image', () => {
  const html = read(out, 'insights/built-with-a-cover/index.html');
  assert.match(html, /<h1>Built with a cover image<\/h1>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/hobiahq\.com\/media\/covers\/shop-counter\.jpg">/);
  assert.match(html, /<meta name="twitter:image" content="https:\/\/hobiahq\.com\/media\/covers\/shop-counter\.jpg">/);
  assert.match(html, /<img src="\/media\/covers\/shop-counter\.jpg" alt="A shop counter at dusk" width="1600" height="900" fetchpriority="high"/);
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  const post = ld.flatMap(j => j['@graph'] || [j]).find(n => n['@type'] === 'BlogPosting');
  assert.equal(post.image, 'https://hobiahq.com/media/covers/shop-counter.jpg');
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
  assert.ok(r.includes('/blog          /insights/           301\n') || r.includes('/blog '));
  assert.match(r, /^\/insights\/old-name\/ \/insights\/built-with-a-cover\/ 301$/m);
  assert.ok(r.split('\n').every(l => !l.includes('301/insights')));
});

test('generated_at is persisted for the deploy step', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, '.build/export-generated-at'), 'utf8').trim(), '1796601600000');
});

test('unreachable export URL exits non-zero after 3 attempts', () => {
  const r = run(['--out', tmp()], { EXPORT_URL: 'http://127.0.0.1:9/export', BUILD_TOKEN: 'x', BUILD_RETRY_DELAY_MS: '1' });
  assert.notEqual(r.status, 0);
  assert.equal((r.stderr.match(/attempt \d of 3/g) || []).length, 3);
});

test('invalid exports fail with a clear message', () => {
  const bad = (obj) => { const f = path.join(tmp(), 'bad.json'); fs.writeFileSync(f, JSON.stringify(obj)); return run(['--local', f, '--out', tmp()]); };
  let r = bad({ articles: [] });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /redirects/);
  r = bad({ articles: [{ slug: 'x', title: 't', date: '2026-01-01' }], redirects: [] });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /description/);
  r = bad({ articles: [], redirects: [{ from: '/evil', to: '/insights/x/' }] });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /\/insights\//);
});

test('an empty export builds', () => {
  const f = path.join(tmp(), 'empty.json'); fs.writeFileSync(f, JSON.stringify({ generated_at: 1, articles: [], redirects: [] }));
  const o = tmp(); const r = run(['--local', f, '--out', o]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(read(o, 'insights/index.html'), /first article is on its way/);
});
