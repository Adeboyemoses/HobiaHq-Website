import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './helpers/d1.mjs';

const TABLES = ['editors', 'login_codes', 'sessions', 'rate_limits', 'articles', 'article_versions', 'redirects', 'media'];

test('schema has all eight tables', async () => {
  const db = createD1();
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  const names = results.map((r) => r.name);
  for (const t of TABLES) assert.ok(names.includes(t), `missing table ${t}`);
});

test('articles.slug is unique', async () => {
  const db = createD1();
  const ins = () =>
    db
      .prepare("INSERT INTO articles (id, slug, status, working, created_at, updated_at, updated_by) VALUES (?, 'same', 'draft', '{}', 1, 1, 'a@b.c')")
      .bind(crypto.randomUUID())
      .run();
  assert.equal((await ins()).success, true);
  await assert.rejects(ins(), /UNIQUE/);
});
