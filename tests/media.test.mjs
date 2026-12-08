import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './helpers/d1.mjs';
import { storeImage, MediaError, MAX_BYTES } from '../shared/media.js';
import { onRequestPost } from '../functions/api/admin/media.js';
import { onRequestGet, onRequestHead } from '../functions/media/[[key]].js';

const EDITOR = { email: 'ed@hobiahq.com', name: 'Ed', role: 'editor' };

function fakeR2(log = []) {
  const m = new Map();
  return {
    m, log, puts: 0, gets: 0, failPut: false,
    meta: new Map(),
    async put(k, v, opts = {}) {
      this.log.push('r2.put');
      if (this.failPut) throw new Error('r2 down');
      this.puts++; m.set(k, v); this.meta.set(k, opts.httpMetadata || {});
    },
    async get(k) {
      this.gets++;
      if (!m.has(k)) return null;
      return { body: new Response(m.get(k)).body, size: m.get(k).byteLength, httpMetadata: this.meta.get(k) };
    },
    async head(k) { this.gets++; return m.has(k) ? { size: m.get(k).byteLength, httpMetadata: this.meta.get(k) } : null; }
  };
}
// Wraps the D1 shim so every prepare() is counted and INSERTs are logged.
function countingDB(db, log) {
  return {
    prepares: 0,
    prepare(sql) {
      this.prepares++;
      if (/^\s*INSERT/i.test(sql)) log.push('db.insert');
      return db.prepare(sql);
    }
  };
}
const setup = () => {
  const log = [];
  return { DB: countingDB(createD1(), log), MEDIA: fakeR2(log), log };
};

function webp(extra = 4, chunk = 'VP8 ') {
  const b = new Uint8Array(16 + extra);
  b.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  b.set([...chunk].map((c) => c.charCodeAt(0)), 12);
  return b;
}
const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const jpg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

async function rejects(p, code) {
  await assert.rejects(p, (e) => e instanceof MediaError && e.code === code);
}

test('valid WebP is stored and served with immutable header', async () => {
  const env = setup();
  const { key, url } = await storeImage(env, EDITOR, ab(webp()), 'image/webp');
  assert.match(key, /^[a-f0-9]{64}\.webp$/);
  assert.equal(url, `/media/${key}`);
  const row = await env.DB.prepare('SELECT * FROM media WHERE key = ?').bind(key).first();
  assert.equal(row.type, 'image/webp');
  assert.equal(row.created_by, EDITOR.email);
  const res = await onRequestGet({ env, request: new Request('https://x/media/' + key), params: { key: [key] } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'image/webp');
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(res.headers.get('Content-Security-Policy'), "default-src 'none'");
  assert.equal(res.headers.get('ETag'), `"${key}"`);
  assert.equal(res.headers.get('Content-Length'), '20');
  assert.equal((await res.arrayBuffer()).byteLength, 20);
  const head = await onRequestHead({ env, request: new Request('https://x/media/' + key, { method: 'HEAD' }), params: { key: [key] } });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('Content-Length'), '20');
  assert.equal(await head.text(), '');
});

test('jpeg and png get their own extensions', async () => {
  const env = setup();
  assert.match((await storeImage(env, EDITOR, ab(jpg()), 'image/jpeg')).key, /\.jpg$/);
  assert.match((await storeImage(env, EDITOR, ab(png()), 'image/png')).key, /\.png$/);
});

test('SVG and other claimed types are rejected', async () => {
  const env = setup();
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
  await rejects(storeImage(env, EDITOR, ab(svg), 'image/svg+xml'), 'bad_type');
  await rejects(storeImage(env, EDITOR, ab(webp()), 'image/gif'), 'bad_type');
});

test('text file renamed x.png is rejected by magic bytes', async () => {
  const env = setup();
  await rejects(storeImage(env, EDITOR, ab(new TextEncoder().encode('hello world, not a png')), 'image/png'), 'bad_type');
});

test('claimed type mismatch is rejected', async () => {
  const env = setup();
  await rejects(storeImage(env, EDITOR, ab(png()), 'image/jpeg'), 'type_mismatch');
});

test('empty body is rejected', async () => {
  await rejects(storeImage(setup(), EDITOR, new ArrayBuffer(0), 'image/png'), 'empty');
});

test('size limit: exactly 5 MB accepted, 5 MB + 1 rejected', async () => {
  const env = setup();
  const big = (n) => { const b = new Uint8Array(n); b.set(png()); return ab(b); };
  const ok = await storeImage(env, EDITOR, big(MAX_BYTES), 'image/png');
  assert.match(ok.key, /\.png$/);
  await rejects(storeImage(env, EDITOR, big(MAX_BYTES + 1), 'image/png'), 'too_large');
});

test('same bytes twice give one row and one R2 object', async () => {
  const env = setup();
  const a = await storeImage(env, EDITOR, ab(webp()), 'image/webp');
  const b = await storeImage(env, EDITOR, ab(webp()), 'image/webp');
  assert.equal(a.key, b.key);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM media').first('n');
  assert.equal(n, 1);
  assert.equal(env.MEDIA.m.size, 1);
});

// Changed rule (I2): serving no longer reads D1. The object existing in MEDIA with an image content type is enough,
// because only storeImage writes there, after checking the magic bytes.
const get = (env, key, headers = {}, ctx = {}) =>
  onRequestGet({ env, request: new Request('https://x/media/' + key, { headers }), params: { key: [key] }, ...ctx });
const noDB = (env) => ({ MEDIA: env.MEDIA, DB: { prepare() { throw new Error('D1 must not be used to serve media'); } } });

test('GET serves an R2 object without touching D1, with type from R2 and length from the object', async () => {
  const env = setup();
  const { key } = await storeImage(env, EDITOR, ab(png()), 'image/png');
  assert.deepEqual(env.MEDIA.meta.get(key), { contentType: 'image/png' }, 'storeImage records the content type in R2');
  const res = await get(noDB(env), key);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'image/png');
  assert.equal(res.headers.get('Content-Length'), String(png().byteLength));
  assert.equal(res.headers.get('ETag'), `"${key}"`);
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(res.headers.get('Content-Security-Policy'), "default-src 'none'");
});

test('GET of a key present in R2 with a non-image or missing content type is 404', async () => {
  const env = setup();
  const key = 'a'.repeat(64) + '.png';
  for (const httpMetadata of [{ contentType: 'text/html' }, { contentType: 'image/svg+xml' }, {}, undefined]) {
    await env.MEDIA.put(key, png(), httpMetadata ? { httpMetadata } : undefined);
    assert.equal((await get(noDB(env), key)).status, 404, JSON.stringify(httpMetadata));
    const head = await onRequestHead({ env: noDB(env), request: new Request('https://x/media/' + key, { method: 'HEAD' }), params: { key: [key] } });
    assert.equal(head.status, 404);
  }
});

test('GET of a key absent from R2 is 404, even with a matching If-None-Match', async () => {
  const env = setup();
  const key = 'b'.repeat(64) + '.png';
  assert.equal((await get(noDB(env), key)).status, 404);
  assert.equal((await get(noDB(env), key, { 'If-None-Match': `"${key}"` })).status, 404);
});

test('If-None-Match with the ETag answers 304 with no body', async () => {
  const env = setup();
  const { key } = await storeImage(env, EDITOR, ab(webp()), 'image/webp');
  for (const inm of [`"${key}"`, `W/"${key}"`, `"other", "${key}"`, '*']) {
    const res = await get(noDB(env), key, { 'If-None-Match': inm });
    assert.equal(res.status, 304, inm);
    assert.equal(res.headers.get('ETag'), `"${key}"`);
    assert.equal(res.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
    assert.equal(await res.text(), '');
  }
  assert.equal((await get(noDB(env), key, { 'If-None-Match': '"something-else"' })).status, 200);
});

test('GET goes through the Workers cache when caches.default exists', async () => {
  const env = setup();
  const { key } = await storeImage(env, EDITOR, ab(png()), 'image/png');
  const store = new Map();
  const cache = {
    async match(req) { return store.get(req.url)?.clone() ?? undefined; },
    async put(req, res) { store.set(req.url, res); }
  };
  const had = 'caches' in globalThis, prev = globalThis.caches;
  globalThis.caches = { default: cache };
  try {
    const waited = [];
    const first = await get(noDB(env), key, {}, { waitUntil: (p) => waited.push(p) });
    assert.equal(first.status, 200);
    await Promise.all(waited);
    assert.equal(store.size, 1, 'a 200 is stored');
    env.MEDIA.gets = 0;
    const second = await get(noDB(env), key, {}, { waitUntil: (p) => waited.push(p) });
    assert.equal(second.status, 200);
    assert.equal(env.MEDIA.gets, 0, 'served from the cache, R2 untouched');
    assert.equal((await second.arrayBuffer()).byteLength, png().byteLength);
    // A 404 is never cached.
    const missing = 'c'.repeat(64) + '.png';
    assert.equal((await get(noDB(env), missing, {}, { waitUntil: (p) => waited.push(p) })).status, 404);
    await Promise.all(waited);
    assert.equal(store.size, 1);
  } finally {
    if (had) globalThis.caches = prev; else delete globalThis.caches;
  }
});

test('malformed keys are 404 and never touch storage, even with row and object present', async () => {
  const env = setup();
  const hex = 'c'.repeat(64);
  const bad = [
    hex.toUpperCase() + '.png', hex + '.gif', hex + '.svg', hex + '.jpeg.png',
    'c'.repeat(63) + '.png', 'c'.repeat(65) + '.png', '../' + hex + '.png', '..%2f' + hex + '.png', hex + '.png/../x'
  ];
  for (const key of bad) {
    await env.DB.prepare('INSERT INTO media (key,type,size,created_at,created_by) VALUES (?,?,?,?,?)').bind(key, 'image/png', 3, 1, 'x').run();
    await env.MEDIA.put(key, png());
  }
  const dbBefore = env.DB.prepares;
  env.MEDIA.gets = 0;
  for (const key of bad) {
    const res = await onRequestGet({ env, request: new Request('https://x/media/'), params: { key: [key] } });
    assert.equal(res.status, 404, key);
  }
  for (const params of [{ key: [hex + '.png', 'x'] }, { key: [] }, {}]) {
    const res = await onRequestGet({ env, request: new Request('https://x/media/'), params });
    assert.equal(res.status, 404, JSON.stringify(params));
  }
  assert.equal(env.DB.prepares, dbBefore, 'DB untouched');
  assert.equal(env.MEDIA.gets, 0, 'R2 untouched');
});

test('failing R2 put leaves no media row', async () => {
  const env = setup();
  env.MEDIA.failPut = true;
  await assert.rejects(storeImage(env, EDITOR, ab(png()), 'image/png'));
  assert.equal(env.log.includes('db.insert'), false);
});

test('R2 put happens before the row insert', async () => {
  const env = setup();
  await storeImage(env, EDITOR, ab(png()), 'image/png');
  assert.deepEqual(env.log, ['r2.put', 'db.insert']);
});

test('WebP signature with a junk first chunk is rejected; image/jpg is accepted as jpeg', async () => {
  const env = setup();
  await rejects(storeImage(env, EDITOR, ab(webp(4, 'JUNK')), 'image/webp'), 'bad_type');
  assert.match((await storeImage(env, EDITOR, ab(jpg()), 'image/jpg')).key, /\.jpg$/);
});

const postReq = (body, headers = {}) => new Request('https://x/api/admin/media', {
  method: 'POST', headers: { 'Content-Type': 'image/png', ...headers }, body
});

test('POST handler: 401 without editor', async () => {
  const res = await onRequestPost({ env: setup(), request: postReq(png()), data: { editor: null } });
  assert.equal(res.status, 401);
});

test('POST handler: stores and returns key and url', async () => {
  const env = setup();
  const res = await onRequestPost({ env, request: postReq(png()), data: { editor: EDITOR } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.url, `/media/${body.key}`);
});

test('POST handler: 413 on oversized Content-Length before reading', async () => {
  const res = await onRequestPost({
    env: setup(), data: { editor: EDITOR },
    request: { headers: new Headers({ 'Content-Type': 'image/png', 'Content-Length': String(MAX_BYTES + 1) }),
      arrayBuffer() { throw new Error('must not read'); } }
  });
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error, 'too_large');
});

test('POST handler: 400 for bad type and for mismatch', async () => {
  const env = setup();
  let res = await onRequestPost({ env, data: { editor: EDITOR }, request: postReq('plain text', { 'Content-Type': 'image/png' }) });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'bad_type');
  res = await onRequestPost({ env, data: { editor: EDITOR }, request: postReq(png(), { 'Content-Type': 'image/jpeg' }) });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'type_mismatch');
});

function streamReq(total, { chunk = 64 * 1024, header, prefix = png() } = {}) {
  const state = { pulled: 0 };
  let sent = 0;
  const body = new ReadableStream({
    pull(c) {
      if (sent >= total) return c.close();
      const n = Math.min(chunk, total - sent);
      const u = new Uint8Array(n);
      if (sent === 0) u.set(prefix.subarray(0, Math.min(prefix.length, n)));
      sent += n; state.pulled += n;
      c.enqueue(u);
    }
  });
  const h = { 'Content-Type': 'image/png' };
  if (header !== undefined) h['Content-Length'] = String(header);
  return { state, request: { headers: new Headers(h), body } };
}

test('POST: streamed body over 5 MB with no Content-Length gives 413 and stops reading early', async () => {
  const total = 200 * 1024 * 1024;
  const { state, request } = streamReq(total);
  const res = await onRequestPost({ env: setup(), data: { editor: EDITOR }, request });
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error, 'too_large');
  assert.ok(state.pulled < MAX_BYTES + 4 * 1024 * 1024, `pulled ${state.pulled}`);
  assert.ok(state.pulled < total / 10);
});

test('POST: lying small Content-Length with a big body gives 413', async () => {
  const { request } = streamReq(MAX_BYTES + 1, { header: 10 });
  const res = await onRequestPost({ env: setup(), data: { editor: EDITOR }, request });
  assert.equal(res.status, 413);
});

test('POST: exactly 5 MB streamed is accepted', async () => {
  const { request } = streamReq(MAX_BYTES);
  const res = await onRequestPost({ env: setup(), data: { editor: EDITOR }, request });
  assert.equal(res.status, 200);
});

test('POST: body read error gives 400 bad_request', async () => {
  const body = new ReadableStream({ pull() { throw new Error('client aborted'); } });
  const res = await onRequestPost({ env: setup(), data: { editor: EDITOR },
    request: { headers: new Headers({ 'Content-Type': 'image/png' }), body } });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'bad_request');
});
