import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isArticleId, articleApi } from '../admin-src/lib/ids.js';
import { normalizeLink, isAllowedHref, isMediaSrc } from '../admin-src/lib/links.js';
import { slugify, autoSlug, SlugFollow, addTopics, authorOptions, docFromForm, formFromDoc, sameDoc } from '../admin-src/lib/doc.js';
import { initialSave, reduceSave, saveStatus } from '../admin-src/lib/savestate.js';
import { rovingIndex } from '../admin-src/lib/roving.js';
import { slugify as serverSlugify } from '../shared/render.mjs';
import { validateDoc } from '../shared/article-rules.js';

const UUID = '3b241101-e2bb-4255-8caf-4136c566a962';

test('isArticleId: only a UUID passes', () => {
  assert.equal(isArticleId(UUID), true);
  assert.equal(isArticleId(UUID.toUpperCase()), true);
  for (const bad of ['', '3f2a-11', '../editors', '..%2Feditors', `${UUID}/publish`, `${UUID} `, ` ${UUID}`, `${UUID}x`, null, undefined, 42]) {
    assert.equal(isArticleId(bad), false, String(bad));
  }
});

test('articleApi: builds an encoded path and refuses a bad id', () => {
  assert.equal(articleApi(UUID), `/api/admin/articles/${UUID}`);
  assert.equal(articleApi(UUID, 'publish'), `/api/admin/articles/${UUID}/publish`);
  assert.throws(() => articleApi('../editors'), /invalid article id/);
});

test('normalizeLink: safe links pass, scheme-less domains get https', () => {
  assert.equal(normalizeLink('https://hobiahq.com/a?b=1#c'), 'https://hobiahq.com/a?b=1#c');
  assert.equal(normalizeLink('  http://example.com  '), 'http://example.com');
  assert.equal(normalizeLink('mailto:hello@hobiahq.com'), 'mailto:hello@hobiahq.com');
  assert.equal(normalizeLink('/insights/x/'), '/insights/x/');
  assert.equal(normalizeLink('#section'), '#section');
  assert.equal(normalizeLink('example.com/page'), 'https://example.com/page');
  assert.equal(normalizeLink('www.example.com'), 'https://www.example.com');
});

test('normalizeLink: dangerous or odd links are refused', () => {
  for (const bad of ['', '   ', 'javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)',
    'data:text/html,<b>x</b>', 'vbscript:msgbox(1)', '//evil.com', '/\\evil.com', 'file:///etc/passwd', 'ftp://x.com', 'hello world', 'https://']) {
    assert.equal(normalizeLink(bad), null, JSON.stringify(bad));
  }
});

test('isAllowedHref: mirrors the public renderer rule', () => {
  assert.equal(isAllowedHref('https://a.com'), true);
  assert.equal(isAllowedHref('/a'), true);
  assert.equal(isAllowedHref('#a'), true);
  assert.equal(isAllowedHref('mailto:a@b.co'), true);
  assert.equal(isAllowedHref('javascript:x'), false);
  assert.equal(isAllowedHref('//a.com'), false);
  assert.equal(isAllowedHref('example.com'), false);
});

test('isMediaSrc: only uploaded media keys', () => {
  const hex = 'a'.repeat(64);
  assert.equal(isMediaSrc(`/media/${hex}.webp?w=800&h=600`), true);
  assert.equal(isMediaSrc(`/media/${hex}.webp`), true);
  assert.equal(isMediaSrc(`/media/${hex}.jpg?w=1&h=2`), true);
  for (const bad of ['https://evil.com/x.png', `/media/${'a'.repeat(63)}.webp`, `/media/${hex}.svg`, 'data:image/png;base64,AAAA', `//media/${hex}.webp`, `/media/${hex}.webp?w=1&onerror=x`, '']) {
    assert.equal(isMediaSrc(bad), false, bad);
  }
});

test('slugify matches the server slugify', () => {
  for (const s of ['Hello World', '  Why we call Hobia a host?  ', 'Ça va: déjà vu!', '---', 'A--B__C']) assert.equal(slugify(s), serverSlugify(s));
});

test('autoSlug: trimmed to 80 characters without a trailing hyphen, never empty', () => {
  assert.equal(autoSlug('Hello World'), 'hello-world');
  assert.equal(autoSlug('!!!'), 'untitled');
  const long = autoSlug('word '.repeat(40));
  assert.ok(long.length <= 80 && !long.endsWith('-'), long);
});

test('SlugFollow: follows the title until edited, never after publishing', () => {
  const f = new SlugFollow({ slug: 'my-title', title: 'My title', published: false });
  assert.equal(f.following, true);
  assert.equal(f.onTitle('My better title'), 'my-better-title');
  assert.equal(f.onSlug('custom'), 'custom');
  assert.equal(f.following, false);
  assert.equal(f.onTitle('Another'), null);

  const g = new SlugFollow({ slug: 'my-title-2', title: 'My title', published: false });
  assert.equal(g.following, false, 'a deduplicated slug was chosen by the server, so it is not auto');
  const p = new SlugFollow({ slug: 'my-title', title: 'My title', published: true });
  assert.equal(p.following, false);
  assert.equal(p.onTitle('New'), null);
});

test('addTopics: splits on commas, trims, dedupes, caps at 10 and 40 chars', () => {
  assert.deepEqual(addTopics([], 'hosting, events ,, Hosting').list, ['hosting', 'events']);
  assert.deepEqual(addTopics(['a'], ' ').list, ['a']);
  const nine = Array.from({ length: 9 }, (_, i) => `t${i}`);
  const r = addTopics(nine, 'x, y, z');
  assert.deepEqual(r.list, [...nine, 'x']);
  assert.match(r.error, /10 topics/);
  const long = addTopics([], 'a'.repeat(41));
  assert.deepEqual(long.list, []);
  assert.match(long.error, /40 characters/);
  assert.deepEqual(addTopics(['Events'], 'events').list, ['Events']);
});

test('authorOptions: editor names plus Hobia, keeps the current value', () => {
  const eds = [{ name: 'Ada' }, { name: 'Bola' }, { name: 'Ada' }, { name: '' }];
  assert.deepEqual(authorOptions(eds, 'Ada'), ['Ada', 'Bola', 'Hobia']);
  assert.deepEqual(authorOptions(eds, 'Old Writer'), ['Ada', 'Bola', 'Hobia', 'Old Writer']);
  assert.deepEqual(authorOptions([], ''), ['Hobia']);
});

const BASE = { title: 'T', description: 'D', date: '2026-12-07', author: 'Ada', tags: ['a'], takeaways: ['x'], body: 'Hi',
  cover: { key: `${'b'.repeat(64)}.webp`, alt: 'A cover', width: 1200, height: 630 }, canonical: null, noindex: true };

test('formFromDoc and docFromForm round trip and keep fields the form does not show', () => {
  const form = formFromDoc(BASE);
  const doc = docFromForm(BASE, { ...form, title: '  New  ', takeaways: ['one', '  ', ' two '] }, 'Body');
  assert.equal(doc.title, 'New');
  assert.deepEqual(doc.takeaways, ['one', 'two']);
  assert.equal(doc.body, 'Body');
  assert.deepEqual(doc.cover, BASE.cover);
  assert.equal(doc.noindex, true);
  assert.equal(doc.canonical, null);
  assert.deepEqual(validateDoc(doc), []);
  assert.deepEqual(docFromForm(BASE, formFromDoc(BASE), BASE.body), BASE);
});

test('docFromForm fills defaults for a legacy doc missing fields', () => {
  const doc = docFromForm({ title: 'x', body: '' }, formFromDoc({ title: 'x' }), '');
  assert.equal(doc.cover, null);
  assert.equal(doc.canonical, null);
  assert.equal(doc.noindex, false);
  assert.deepEqual(doc.tags, []);
});

test('sameDoc compares by value', () => {
  assert.equal(sameDoc(BASE, structuredClone(BASE)), true);
  assert.equal(sameDoc(BASE, { ...BASE, body: 'x' }), false);
});

// ---- save state machine
const run = (events, s = initialSave(100)) => events.reduce(reduceSave, s);

test('save: an edit marks dirty, a save cycle marks saved with the new token', () => {
  let s = run([{ type: 'edit' }]);
  assert.equal(s.dirty, true);
  assert.equal(saveStatus(s).text, 'Unsaved changes');
  s = reduceSave(s, { type: 'start' });
  assert.equal(saveStatus(s).text, 'Saving...');
  s = reduceSave(s, { type: 'ok', token: 200, at: Date.UTC(2026, 11, 7, 14, 2) });
  assert.equal(s.dirty, false);
  assert.equal(s.token, 200);
  assert.match(saveStatus(s, (ms) => new Date(ms).toISOString().slice(11, 16)).text, /^Saved 14:02$/);
});

test('save: edits during a save stay dirty afterwards', () => {
  const s = run([{ type: 'edit' }, { type: 'start' }, { type: 'edit' }, { type: 'ok', token: 101, at: 1 }]);
  assert.equal(s.dirty, true);
  assert.equal(s.token, 101);
  assert.equal(s.saving, false);
});

test('save: a failure keeps the changes and blocks auto retry until the next edit', () => {
  let s = run([{ type: 'edit' }, { type: 'start' }, { type: 'fail', message: 'Network down.' }]);
  assert.equal(s.dirty, true);
  assert.equal(saveStatus(s).text, 'Could not save: Network down.');
  assert.equal(s.retry, false);
  s = reduceSave(s, { type: 'edit' });
  assert.equal(s.retry, true);
  assert.equal(saveStatus(s).text, 'Unsaved changes');
});

test('save: a conflict is final', () => {
  let s = run([{ type: 'edit' }, { type: 'start' }, { type: 'conflict' }]);
  assert.equal(s.conflict, true);
  assert.equal(saveStatus(s).text, 'Someone else changed this article. Reload to see their version.');
  s = run([{ type: 'edit' }, { type: 'start' }, { type: 'ok', token: 1, at: 1 }], s);
  assert.equal(s.conflict, true);
  assert.equal(s.saving, false);
  assert.equal(s.token, 100, 'no token is adopted after a conflict');
});

test('save: a token from publish or unpublish is adopted without changing dirtiness', () => {
  const s = run([{ type: 'edit' }, { type: 'token', token: 555 }]);
  assert.equal(s.token, 555);
  assert.equal(s.dirty, true);
});

test('rovingIndex: arrows wrap, Home and End jump, other keys do nothing', () => {
  assert.equal(rovingIndex(0, 'ArrowRight', 5), 1);
  assert.equal(rovingIndex(4, 'ArrowRight', 5), 0);
  assert.equal(rovingIndex(0, 'ArrowLeft', 5), 4);
  assert.equal(rovingIndex(2, 'Home', 5), 0);
  assert.equal(rovingIndex(2, 'End', 5), 4);
  assert.equal(rovingIndex(2, 'a', 5), null);
});

// ---- shell fixes
import { errorMessage } from '../admin-src/lib/errors.js';
import { h } from '../admin-src/lib/dom.js';

test('errorMessage: invalid_slug shows the server message, conflict has plain copy', () => {
  assert.equal(errorMessage({ status: 400, code: 'invalid_slug', data: { message: 'Another article already uses that address.' } }), 'Another article already uses that address.');
  assert.match(errorMessage({ status: 400, code: 'invalid_slug', data: {} }), /lowercase/);
  assert.equal(errorMessage({ status: 409, code: 'conflict' }), 'Someone else changed this article. Reload to see their version.');
});

test('h(): a string on* value is ignored, never set as an attribute', () => {
  const attrs = {}, listeners = {};
  const fake = { setAttribute: (k, v) => { attrs[k] = v; }, addEventListener: (k, fn) => { listeners[k] = fn; }, append() {} };
  const saved = globalThis.document;
  globalThis.document = { createElement: () => fake, createTextNode: (t) => t };
  try {
    const fn = () => {};
    h('button', { onclick: 'alert(1)', onmouseover: fn, title: 'x' });
    assert.equal(attrs.onclick, undefined);
    assert.equal(listeners.mouseover, fn);
    assert.equal(attrs.title, 'x');
  } finally { globalThis.document = saved; }
});

test('save: clean clears dirty when the content is back to what was saved, but not mid-save', () => {
  assert.equal(run([{ type: 'edit' }, { type: 'clean' }]).dirty, false);
  assert.equal(saveStatus(run([{ type: 'edit' }, { type: 'clean' }])).text, '');
  assert.equal(run([{ type: 'edit' }, { type: 'start' }, { type: 'clean' }]).dirty, true);
});

// ---- fix round 1
import { escapeHtmlInMarkdown } from '../admin-src/lib/markdown.js';
import { reconcileLostSave, unsavedText, stableJson } from '../admin-src/lib/recover.js';

test('escapeHtmlInMarkdown: only what could start a tag, autolink, comment or entity', () => {
  assert.equal(escapeHtmlInMarkdown('<script>alert(1)</script>'), '\\<script>alert(1)\\</script>');
  assert.equal(escapeHtmlInMarkdown('<!-- x -->'), '\\<!-- x -->');
  assert.equal(escapeHtmlInMarkdown('<https://x.com>'), '\\<https://x.com>');
  assert.equal(escapeHtmlInMarkdown('a < b and revenue > costs'), 'a < b and revenue > costs');
  assert.equal(escapeHtmlInMarkdown('R&D, &lt; and &#39;'), 'R&D, \\&lt; and \\&#39;');
  assert.equal(escapeHtmlInMarkdown('a <3 b'), 'a <3 b');
});

const SENT = { doc: { title: 'T', description: '', date: '2026-12-07', author: 'Hobia', tags: [], takeaways: [], body: 'x', cover: null, canonical: null, noindex: false }, slug: 't' };
const server = (over = {}) => ({ slug: 't', updated_at: 200, working: { ...SENT.doc }, ...over });

test('stableJson ignores key order', () => {
  assert.equal(stableJson({ a: 1, b: { d: 2, c: [1, { f: 1, e: 2 }] } }), stableJson({ b: { c: [1, { e: 2, f: 1 }], d: 2 }, a: 1 }));
  assert.notEqual(stableJson({ a: 1 }), stableJson({ a: 2 }));
});

test('reconcileLostSave: our save landed -> saved with the new token', () => {
  const reordered = { noindex: false, ...SENT.doc };
  assert.deepEqual(reconcileLostSave({ sent: SENT, sentToken: 100, server: server({ working: reordered }) }), { kind: 'saved', token: 200 });
});

test('reconcileLostSave: nothing changed on the server -> unsaved (retry later)', () => {
  assert.deepEqual(reconcileLostSave({ sent: SENT, sentToken: 100, server: server({ updated_at: 100, working: { ...SENT.doc, body: 'old' } }) }), { kind: 'unsaved' });
});

test('reconcileLostSave: someone else saved -> conflict', () => {
  assert.deepEqual(reconcileLostSave({ sent: SENT, sentToken: 100, server: server({ working: { ...SENT.doc, body: 'theirs' } }) }), { kind: 'conflict' });
  assert.deepEqual(reconcileLostSave({ sent: SENT, sentToken: 100, server: server({ slug: 'other' }) }), { kind: 'conflict' });
  assert.deepEqual(reconcileLostSave({ sent: SENT, sentToken: 100, server: null }), { kind: 'unsaved' });
});

test('unsavedText: every field as plain text, body last', () => {
  const text = unsavedText({ ...SENT.doc, title: 'My title', tags: ['a', 'b'], takeaways: ['one'], body: '## Hi\n\nThere' }, 'my-title');
  assert.match(text, /^Title: My title\n/);
  assert.match(text, /Address: \/insights\/my-title\/\n/);
  assert.match(text, /Topics: a, b\n/);
  assert.match(text, /In short:\n- one\n/);
  assert.ok(text.endsWith('Article body (Markdown):\n\n## Hi\n\nThere\n'));
});
