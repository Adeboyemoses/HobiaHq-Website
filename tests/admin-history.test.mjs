import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindLabel, versionRows, restoredMatches } from '../admin-src/lib/history.js';

test('kindLabel: plain words for each stored kind, a neutral word for anything else', () => {
  assert.equal(kindLabel('manual'), 'Saved');
  assert.equal(kindLabel('publish'), 'Published');
  assert.equal(kindLabel('import'), 'Imported');
  assert.equal(kindLabel('something-new'), 'Version');
  assert.equal(kindLabel(undefined), 'Version');
});

test('versionRows: keeps the server order (newest first), local time, who, and labels', () => {
  const now = Date.parse('2026-12-09T08:00:00Z');
  const rows = versionRows([
    { id: 9, kind: 'publish', created_at: Date.parse('2026-12-09T07:30:00Z'), created_by: 'ed@hobiahq.com' },
    { id: 4, kind: 'manual', created_at: Date.parse('2026-12-08T23:30:00Z'), created_by: null }
  ], 'Africa/Lagos', now);
  assert.deepEqual(rows.map((r) => r.id), [9, 4]);
  assert.equal(rows[0].label, 'Published');
  assert.equal(rows[0].when, 'Wed 9 Dec, 08:30 (Lagos time)');
  assert.equal(rows[0].who, 'ed@hobiahq.com');
  assert.equal(rows[1].when, 'Wed 9 Dec, 00:30 (Lagos time)', 'a late-evening UTC time is the next day in Lagos');
  assert.equal(rows[1].who, 'unknown');
});

test('versionRows: tolerates junk', () => {
  assert.deepEqual(versionRows(null, 'UTC'), []);
  const [r] = versionRows([{ id: 1, kind: 'manual', created_at: 'x' }], 'UTC');
  assert.equal(r.when, '');
});

test('restoredMatches: a lost restore answer counts only when the server now holds that exact doc under a new token', () => {
  const doc = { title: 'A', tags: ['x'], body: 'b' };
  assert.equal(restoredMatches({ working: { body: 'b', tags: ['x'], title: 'A' }, updated_at: 6 }, doc, 5), true, 'key order does not matter');
  assert.equal(restoredMatches({ working: doc, updated_at: 5 }, doc, 5), false, 'token unchanged: nothing landed');
  assert.equal(restoredMatches({ working: { ...doc, title: 'B' }, updated_at: 6 }, doc, 5), false, 'someone else changed it');
  assert.equal(restoredMatches(null, doc, 5), false);
});
