import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderBody, slugify, bodyStats } from '../shared/render.mjs';

test('block html is stripped', () => { assert.ok(!renderBody('<script>alert(1)</script>hi').includes('<script')); });
test('inline html is stripped', () => {
  assert.ok(!renderBody('<img src=x onerror=alert(1)>').includes('onerror'));
  assert.ok(!renderBody('a <b onclick=x>b</b> c').includes('<b'));
});
test('javascript: links render as text', () => {
  const h = renderBody('[x](javascript:alert(1))');
  assert.ok(!h.includes('javascript:')); assert.ok(!h.includes('href')); assert.ok(h.includes('x'));
});
test('obfuscated and other schemes are refused', () => {
  for (const u of ['JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'data:text/html,hi', 'vbscript:x', '//evil.com', 'relative.html'])
    assert.ok(!renderBody(`[x](<${u}>)`).includes('href'), u);
  assert.ok(!renderBody('![a](javascript:alert(1))').includes('src'));
});
test('allowed schemes keep href', () => {
  for (const u of ['http://a.com', 'https://a.com', 'mailto:a@b.com', '/x/', '#top'])
    assert.ok(renderBody(`[x](${u})`).includes('href='), u);
});
test('headings get slug ids', () => { assert.ok(renderBody('## Two words').includes('<h2 id="two-words">')); });
test('images', () => {
  const h = renderBody('![Alt](/media/a.webp?w=1200&h=630 "Cap")');
  for (const s of ['<figure>', 'alt="Alt"', 'width="1200"', 'height="630"', '<figcaption>Cap</figcaption>', 'src="/media/a.webp"', 'loading="lazy"', 'decoding="async"']) assert.ok(h.includes(s), s);
  assert.ok(!h.includes('?w='));
});
test('external links get rel=noopener, internal do not', () => {
  assert.ok(renderBody('[x](https://example.com)').includes('rel="noopener"'));
  assert.ok(!renderBody('[x](/a/)').includes('rel='));
  assert.ok(!renderBody('[x](https://hobiahq.com/a/)').includes('rel='));
});
test('slugify', () => { assert.equal(slugify('  Hello, World!  '), 'hello-world'); });
test('bodyStats', () => {
  assert.deepEqual(bodyStats('one two three'), { words: 3, minutes: 1 });
  assert.equal(bodyStats('w '.repeat(440)).minutes, 2);
});

test('escaped < and & and plain > render as literal characters, never as markup', () => {
  assert.equal(renderBody('a \\< b'), '<p>a &lt; b</p>\n');
  assert.equal(renderBody('revenue > costs'), '<p>revenue &gt; costs</p>\n');
  assert.equal(renderBody('\\&lt; is how you write it'), '<p>&amp;lt; is how you write it</p>\n');
  const typed = renderBody('\\<script>alert(1)\\</script> and \\<img src=x onerror=alert(1)>');
  assert.ok(!/<script|<img/i.test(typed), typed);
  assert.ok(typed.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});
