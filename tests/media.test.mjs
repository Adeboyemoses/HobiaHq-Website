import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './helpers/d1.mjs';
import { storeImage, MediaError, MAX_BYTES } from '../shared/media.js';
import { onRequestPost } from '../functions/api/admin/media.js';
import { onRequestGet, onRequestHead } from '../functions/media/[[key]].js';

const EDITOR = { email: 'ed@hobiahq.com', name: 'Ed', role: 'editor' };

function fakeR2() {
  const m = new Map();
  return {
    m,
    puts: 0,
    async put(k, v) { this.puts++; m.set(k, v); },
    async get(k) {
      if (!m.has(k)) return null;
      const v = m.get(k);
      return { body: new Response(v).body };
    }
  };
}
const setup = () => ({ DB: createD1(), MEDIA: fakeR2() });

function webp(extra = 4) {
  const b = new Uint8Array(12 + extra);
  b.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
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
  assert.equal((await res.arrayBuffer()).byteLength, 16);
  const head = await onRequestHead({ env, request: new Request('https://x/media/' + key, { method: 'HEAD' }), params: { key: [key] } });
  assert.equal(head.status, 200);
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

test('GET of a key not in media is 404 even if present in R2', async () => {
  const env = setup();
  const key = 'a'.repeat(64) + '.png';
  await env.MEDIA.put(key, png());
  const res = await onRequestGet({ env, request: new Request('https://x/media/' + key), params: { key: [key] } });
  assert.equal(res.status, 404);
});

test('row present but object missing is 404', async () => {
  const env = setup();
  const key = 'b'.repeat(64) + '.png';
  await env.DB.prepare('INSERT INTO media (key,type,size,created_at,created_by) VALUES (?,?,?,?,?)').bind(key, 'image/png', 1, 1, 'x').run();
  const res = await onRequestGet({ env, request: new Request('https://x/media/' + key), params: { key: [key] } });
  assert.equal(res.status, 404);
});

test('malformed keys are 404 without touching storage', async () => {
  const env = setup();
  const hex = 'c'.repeat(64);
  for (const params of [
    { key: ['..', 'etc'] }, { key: ['../' + hex + '.png'] }, { key: [hex.toUpperCase() + '.png'] },
    { key: [hex + '.gif'] }, { key: [hex + '.svg'] }, { key: [hex + '.jpeg.png'] }, { key: [hex, 'x'] }, { key: [] }, {}
  ]) {
    const res = await onRequestGet({ env, request: new Request('https://x/media/'), params });
    assert.equal(res.status, 404, JSON.stringify(params));
  }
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
