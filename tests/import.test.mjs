import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createD1 } from './helpers/d1.mjs';
import { articlesToSql } from '../scripts/import-articles.mjs';
import { validateDoc } from '../shared/article-rules.js';
import { isArticleId } from '../admin-src/lib/ids.js';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'import-'));
  writeFileSync(join(dir, '2026-12-01-first-post.md'), `---
title: "It's a first post"
description: Short one
date: 2026-12-01
author: Ada
tags:
  - Product
takeaways:
  - One point
draft: true
---

It's the body.

Second paragraph with 'quotes' and a line
break.
`);
  writeFileSync(join(dir, 'second.md'), `---
title: Second
description: Two
date: 2026-12-02
---

Plain body.
`);
  return dir;
}

test('import creates two draft rows and is idempotent', async () => {
  const db = createD1();
  const sql = articlesToSql(fixture());
  await db.exec(sql);
  await db.exec(sql);
  const { results } = await db.prepare('SELECT * FROM articles ORDER BY slug').all();
  assert.equal(results.length, 2);
  assert.deepEqual(results.map((r) => r.slug), ['first-post', 'second']);
  for (const r of results) {
    assert.equal(r.status, 'draft');
    assert.equal(r.live, null);
    assert.equal(r.updated_by, 'import');
    assert.ok(isArticleId(r.id));
    assert.equal(r.created_at, r.updated_at);
    assert.deepEqual(validateDoc(JSON.parse(r.working)), []);
  }
  const first = JSON.parse(results[0].working);
  assert.equal(first.title, "It's a first post");
  assert.equal(first.body, "It's the body.\n\nSecond paragraph with 'quotes' and a line\nbreak.");
  assert.equal(first.author, 'Ada');
  assert.equal(results[0].created_at, Date.UTC(2026, 11, 1));
  assert.equal(JSON.parse(results[1].working).author, 'Hobia');
});

test('the SQL for the real content folder executes cleanly', async () => {
  const db = createD1();
  await db.exec(articlesToSql(new URL('../content/insights', import.meta.url).pathname));
  const n = await db.prepare('SELECT COUNT(*) AS n FROM articles').first('n');
  assert.ok(n >= 3);
});

test('M8: a re-run is idempotent even after an editor renamed an imported article', async () => {
  const db = createD1();
  const sql = articlesToSql(fixture());
  await db.exec(sql);
  await db.prepare("UPDATE articles SET slug = 'renamed-by-editor' WHERE slug = 'first-post'").run();
  await db.exec(sql);
  const { results } = await db.prepare('SELECT slug FROM articles ORDER BY slug').all();
  assert.deepEqual(results.map((r) => r.slug), ['renamed-by-editor', 'second'], 'no duplicate and no error');
});
