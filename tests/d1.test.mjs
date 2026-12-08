import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './helpers/d1.mjs';

const ins = (db, email) =>
  db.prepare("INSERT INTO editors (email, name, role, created_at) VALUES (?, 'n', 'admin', 1)").bind(email);

test('batch with a SELECT returns rows', async () => {
  const db = createD1();
  const [w, r] = await db.batch([ins(db, 'a@b.c'), db.prepare('SELECT email FROM editors')]);
  assert.equal(w.meta.changes, 1);
  assert.deepEqual(w.results, []);
  assert.deepEqual(r.results, [{ email: 'a@b.c' }]);
  assert.equal(r.success, true);
});

test('first() supports column name and plain rows', async () => {
  const db = createD1();
  await ins(db, 'a@b.c').run();
  assert.deepEqual(await db.prepare('SELECT email FROM editors').first(), { email: 'a@b.c' });
  assert.equal(await db.prepare('SELECT email FROM editors').first('email'), 'a@b.c');
  assert.equal(await db.prepare('SELECT email FROM editors WHERE 0').first(), null);
});

test('concurrent batch() calls both succeed', async () => {
  const db = createD1();
  const [a, b] = await Promise.all([db.batch([ins(db, 'a@b.c')]), db.batch([ins(db, 'd@e.f')])]);
  assert.equal(a.length + b.length, 2);
  const { results } = await db.prepare('SELECT email FROM editors').all();
  assert.equal(results.length, 2);
});
