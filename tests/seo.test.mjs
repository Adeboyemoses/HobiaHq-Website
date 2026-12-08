import { test } from 'node:test';
import assert from 'node:assert/strict';
import { meter, TITLE_RANGE, SUMMARY_RANGE } from '../shared/seo-meter.js';
import { checklist, validateCanonical } from '../shared/article-rules.js';
import { formFromDoc, docFromForm, sendableDoc } from '../admin-src/lib/doc.js';
import { unsavedText } from '../admin-src/lib/recover.js';
import { searchResult, shareCard } from '../admin-src/editor/seo.js';

const s = (n) => 'a'.repeat(n);

test('title meter: 29 short, 30 good, 70 good, 71 long', () => {
  assert.deepEqual(TITLE_RANGE, { min: 30, max: 70 });
  for (const [n, state] of [[29, 'short'], [30, 'good'], [70, 'good'], [71, 'long']]) assert.equal(meter(s(n), TITLE_RANGE).state, state, String(n));
});

test('summary meter: 119 short, 120 good, 160 good, 161 long', () => {
  assert.deepEqual(SUMMARY_RANGE, { min: 120, max: 160 });
  for (const [n, state] of [[119, 'short'], [120, 'good'], [160, 'good'], [161, 'long']]) assert.equal(meter(s(n), SUMMARY_RANGE).state, state, String(n));
});

test('meter: empty, whitespace-only, trimmed and collapsed whitespace', () => {
  assert.deepEqual(meter('', TITLE_RANGE), { length: 0, state: 'short' });
  assert.deepEqual(meter('   \n\t ', TITLE_RANGE), { length: 0, state: 'short' });
  assert.equal(meter('  hello  ', TITLE_RANGE).length, 5);
  assert.equal(meter('a  b   c', TITLE_RANGE).length, 5);
  assert.equal(meter(` ${s(30)} `, TITLE_RANGE).state, 'good');
  assert.equal(meter(undefined, TITLE_RANGE).length, 0);
});

test('validateCanonical: empty or https only', () => {
  for (const v of ['', null, undefined, 'https://example.com/a']) assert.equal(validateCanonical(v), null, String(v));
  for (const v of ['http://example.com', 'example.com', 'javascript:alert(1)', 'https://']) assert.ok(validateCanonical(v), v);
});

const doc = (o = {}) => ({ title: s(40), description: s(140), date: '2026-12-07', author: 'Ed', tags: ['a'], takeaways: ['x'], body: 'b',
  cover: { key: 'k', alt: 'alt', width: 1, height: 1 }, canonical: null, noindex: false, ...o });

test('checklist: summary and topic warnings do not block', () => {
  assert.deepEqual(checklist(doc()), { blocking: [], warnings: [] });
  const short = checklist(doc({ description: s(50) }));
  assert.equal(short.blocking.length, 0);
  assert.ok(short.warnings.some((w) => /summary/i.test(w) && /short/i.test(w)));
  assert.ok(checklist(doc({ description: s(200) })).warnings.some((w) => /summary/i.test(w) && /long/i.test(w)));
  assert.ok(checklist(doc({ tags: [] })).warnings.some((w) => /topic/i.test(w)));
  assert.ok(checklist(doc({ title: s(10) })).warnings.some((w) => /title/i.test(w)));
});

test('canonical and noindex are editable and written back', () => {
  const base = doc({ canonical: 'https://old.example/a', noindex: false });
  const form = formFromDoc(base);
  assert.equal(form.canonical, 'https://old.example/a');
  assert.equal(form.noindex, false);
  assert.deepEqual(docFromForm(base, form, 'b'), { ...base, title: base.title });
  const next = docFromForm(base, { ...form, canonical: '  https://new.example/b  ', noindex: true }, 'b');
  assert.equal(next.canonical, 'https://new.example/b');
  assert.equal(next.noindex, true);
  assert.equal(docFromForm(base, { ...form, canonical: '  ' }, 'b').canonical, null);
  // an invalid address is kept as typed (never swapped for an older value); the editor refuses to send it
  const bad = docFromForm(base, { ...form, canonical: 'http://nope' }, 'b');
  assert.equal(bad.canonical, 'http://nope');
  assert.ok(validateCanonical(bad.canonical));
  // a stale base can never bring back or erase a value: the form decides
  assert.equal(docFromForm({ ...base, canonical: null }, { ...form, canonical: 'https://a.com' }, 'b').canonical, 'https://a.com');
  assert.equal(docFromForm({ ...base, canonical: 'https://old' }, { ...form, canonical: '' }, 'b').canonical, null);
});

test('unsavedText includes canonical and noindex', () => {
  const t = unsavedText(doc({ canonical: 'https://x.example/a', noindex: true }), 'my-slug');
  assert.match(t, /Canonical address: https:\/\/x\.example\/a/);
  assert.match(t, /Hidden from search engines: yes/);
  assert.match(unsavedText(doc(), 's'), /Canonical address: none/);
  assert.match(unsavedText(doc(), 's'), /Hidden from search engines: no/);
});

test('the raw typed canonical appears in the recovery text', () => {
  const d = docFromForm(doc(), { ...formFromDoc(doc()), canonical: 'htp:/typo' }, 'b');
  assert.match(unsavedText(d, 's'), /Canonical address: htp:\/typo/);
});

test('search result preview: title, address line, summary clamped with an ellipsis', () => {
  const r = searchResult({ title: 'My title', description: s(200), slug: 'my-slug' });
  assert.equal(r.title, 'My title');
  assert.equal(r.url, 'hobiahq.com › insights › my-slug');
  assert.equal(r.summary.length, 160);
  assert.ok(r.summary.endsWith('…'));
  assert.equal(searchResult({ title: '', description: 'short', slug: 'x' }).summary, 'short');
  assert.ok(searchResult({ title: '', description: '', slug: 'x' }).title);
});

test('share card preview: cover from /media or a placeholder', () => {
  const c = shareCard({ title: 'T', description: 'D', cover: { key: `${'a'.repeat(64)}.webp`, alt: 'x' } });
  assert.equal(c.image, `/media/${'a'.repeat(64)}.webp`);
  assert.equal(c.domain, 'hobiahq.com');
  assert.equal(shareCard({ title: 'T', description: 'D', cover: null }).image, null);
  assert.equal(shareCard({ title: 'T', description: 'D', cover: { key: '../x' } }).image, null);
  assert.equal(shareCard({ title: 'T', description: 'D', cover: null }).placeholder, 'The cover photo will appear here');
});

test('sendableDoc: an invalid typed canonical is replaced by the stored one, the rest still saves', () => {
  const stored = doc({ canonical: 'https://stored.example/x' });
  const typed = docFromForm(stored, { ...formFromDoc(stored), canonical: 'http://typo' }, 'a brand new body');
  const sent = sendableDoc(typed, stored.canonical);
  assert.equal(sent.canonical, 'https://stored.example/x');
  assert.equal(sent.body, 'a brand new body');
  assert.equal(typed.canonical, 'http://typo');   // the raw value stays in the editor's own state
  assert.match(unsavedText(typed, 's'), /Canonical address: http:\/\/typo/);
});

test('sendableDoc: stored null stays null; a valid or empty canonical is sent as typed', () => {
  const base = doc({ canonical: null });
  const typed = docFromForm(base, { ...formFromDoc(base), canonical: 'nope' }, 'b');
  assert.equal(sendableDoc(typed, null).canonical, null);
  assert.equal(sendableDoc(typed, undefined).canonical, null);
  const ok = docFromForm(base, { ...formFromDoc(base), canonical: 'https://ok.example' }, 'b');
  assert.equal(sendableDoc(ok, null).canonical, 'https://ok.example');
  const empty = docFromForm(doc({ canonical: 'https://old' }), { ...formFromDoc(base), canonical: '' }, 'b');
  assert.equal(sendableDoc(empty, 'https://old').canonical, null);
  // two typos in a row send the same doc, so there is nothing new to save and no retry loop
  const t2 = docFromForm(base, { ...formFromDoc(base), canonical: 'nope2' }, 'b');
  assert.equal(JSON.stringify(sendableDoc(typed, null)), JSON.stringify(sendableDoc(t2, null)));
});

test('checklist: an empty (trimmed) title or summary blocks publishing; short and long stay warnings', () => {
  const t = checklist(doc({ title: '   ' }));
  assert.ok(t.blocking.includes('Add a title.'));
  const d = checklist(doc({ description: ' \n ' }));
  assert.ok(d.blocking.includes('Add a summary (it appears in search results).'));
  assert.ok(!d.warnings.some((w) => /summary/i.test(w)), 'no duplicate "summary is short" warning when it is empty');
  assert.equal(checklist(doc({ description: s(5) })).blocking.length, 0);
  assert.equal(checklist(doc({ description: s(500) })).blocking.length, 0);
  assert.equal(checklist(doc({ title: s(2) })).blocking.length, 0);
});

test('publicArticleProblems is the one rule set for publish and build', async () => {
  const { publicArticleProblems } = await import('../shared/article-rules.js');
  assert.deepEqual(publicArticleProblems(doc()), []);
  assert.deepEqual(publicArticleProblems(doc({ title: ' ', description: '', date: '2026-02-31' })).map((p) => p.field), ['title', 'description', 'date']);
  assert.deepEqual(publicArticleProblems(null).map((p) => p.field), ['title', 'description', 'date']);
});
