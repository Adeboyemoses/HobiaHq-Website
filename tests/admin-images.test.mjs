import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isAcceptedType, downscaleSize, coverGeometry, centerOffset, clampOffset, moveOffset, mediaPath, coverValue, MEDIA_KEY_RE
} from '../admin-src/lib/imagemath.js';
import { isMediaSrc } from '../admin-src/lib/links.js';
import { validateDoc } from '../shared/article-rules.js';

const KEY = `${'a1'.repeat(32)}.webp`;

test('isAcceptedType: JPEG, PNG and WebP only', () => {
  for (const t of ['image/jpeg', 'image/png', 'image/webp', 'IMAGE/PNG']) assert.equal(isAcceptedType(t), true, t);
  for (const t of ['image/svg+xml', 'image/gif', 'application/pdf', 'text/html', '', null, undefined]) assert.equal(isAcceptedType(t), false, String(t));
});

test('downscaleSize: caps the width at 2000, keeps the ratio, never scales up', () => {
  assert.deepEqual(downscaleSize(6000, 4000), { width: 2000, height: 1333 });
  assert.deepEqual(downscaleSize(2000, 1000), { width: 2000, height: 1000 });
  assert.deepEqual(downscaleSize(800, 600), { width: 800, height: 600 });
  assert.deepEqual(downscaleSize(10000, 1), { width: 2000, height: 1 });
});

test('coverGeometry: covers the 1200x630 frame, flags an enlargement', () => {
  const wide = coverGeometry(2000, 1000);
  assert.equal(wide.upscaled, false);
  assert.equal(wide.dw, 1260);
  const tall = coverGeometry(1000, 2000);
  assert.equal(tall.dw, 1200);
  assert.equal(tall.dh, 2400);
  assert.equal(coverGeometry(600, 315).upscaled, true);
  assert.equal(coverGeometry(1200, 630).upscaled, false);
});

test('centerOffset and clampOffset: centred start, never an empty edge', () => {
  const g = coverGeometry(2000, 1000);
  assert.deepEqual(centerOffset(g), { x: (1200 - 1260) / 2, y: 0 });
  assert.deepEqual(clampOffset({ x: 50, y: 50 }, g), { x: 0, y: 0 });
  assert.deepEqual(clampOffset({ x: -500, y: -500 }, g), { x: -60, y: 0 });
  const tall = coverGeometry(1000, 2000);
  assert.deepEqual(moveOffset(centerOffset(tall), 0, 99999, tall, 1200, 630), { x: 0, y: 0 });
  assert.deepEqual(moveOffset(centerOffset(tall), 0, -99999, tall, 1200, 630), { x: 0, y: 630 - 2400 });
  assert.deepEqual(clampOffset({ x: -5, y: 5 }, coverGeometry(1200, 630)), { x: 0, y: 0 });
});

test('mediaPath: /media/<key>?w=&h= and the editor image rule accepts it', () => {
  const p = mediaPath(KEY, 1200, 630);
  assert.equal(p, `/media/${KEY}?w=1200&h=630`);
  assert.equal(isMediaSrc(p), true);
  assert.equal(MEDIA_KEY_RE.test(KEY), true);
  assert.throws(() => mediaPath('../x.png', 1, 1), /key/);
  assert.throws(() => mediaPath(KEY, 0, 5), /size/);
  assert.throws(() => mediaPath(KEY, 1.5, 5), /size/);
  assert.throws(() => mediaPath(KEY, 20000, 5), /size/);
});

test('coverValue: no photo gives null; alt is trimmed', () => {
  const pending = { key: KEY, width: 1200, height: 630 };
  assert.equal(coverValue(null, 'A cat'), null);
  const c = coverValue(pending, '  A cat on a sofa  ');
  assert.deepEqual(c, { key: KEY, alt: 'A cat on a sofa', width: 1200, height: 630 });
  const doc = { title: 't', description: 'd', date: '2026-01-01', author: 'a', tags: [], takeaways: [], body: '', cover: c, canonical: null, noindex: false };
  assert.deepEqual(validateDoc(doc), []);
});

test('coverValue: blank alt on a pending cover keeps the cover with alt "" and the doc is valid', () => {
  const c = coverValue({ key: KEY, width: 1200, height: 630 }, '  ');
  assert.deepEqual(c, { key: KEY, alt: '', width: 1200, height: 630 });
  const doc = { title: 't', description: 'd', date: '2026-01-01', author: 'a', tags: [], takeaways: [], body: '', cover: c, canonical: null, noindex: false };
  assert.deepEqual(validateDoc(doc), []);
});

test('escapeMarkdownTitle: backslash is escaped before the quote', async () => {
  const { escapeMarkdownTitle } = await import('../admin-src/lib/markdown.js');
  assert.equal(escapeMarkdownTitle('say "hi"'), 'say \\"hi\\"');
  assert.equal(escapeMarkdownTitle('ends with \\'), 'ends with \\\\');
});
