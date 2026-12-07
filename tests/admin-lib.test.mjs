import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relativeTime } from '../admin-src/lib/time.js';
import { parseRoute } from '../admin-src/lib/route.js';
import { errorMessage, MESSAGES } from '../admin-src/lib/errors.js';

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const S = 1000, M = 60 * S, H = 60 * M, D = 24 * H;

test('relativeTime: recent past', () => {
  assert.equal(relativeTime(NOW, NOW), 'just now');
  assert.equal(relativeTime(NOW - 30 * S, NOW), 'just now');
  assert.equal(relativeTime(NOW - 60 * S, NOW), '1 minute ago');
  assert.equal(relativeTime(NOW - 5 * M, NOW), '5 minutes ago');
  assert.equal(relativeTime(NOW - 59 * M, NOW), '59 minutes ago');
  assert.equal(relativeTime(NOW - H, NOW), '1 hour ago');
  assert.equal(relativeTime(NOW - 2 * H - 10 * M, NOW), '2 hours ago');
  assert.equal(relativeTime(NOW - 23 * H, NOW), '23 hours ago');
  assert.equal(relativeTime(NOW - 30 * H, NOW), 'yesterday');
  assert.equal(relativeTime(NOW - 3 * D, NOW), '3 days ago');
  assert.equal(relativeTime(NOW - 6 * D, NOW), '6 days ago');
});

test('relativeTime: a week or more falls back to a date', () => {
  assert.equal(relativeTime(Date.UTC(2026, 10, 20, 12), NOW), '20 Nov 2026');
  assert.equal(relativeTime(Date.UTC(2025, 0, 2, 12), NOW), '2 Jan 2025');
});

test('relativeTime: future times (scheduled)', () => {
  assert.equal(relativeTime(NOW + 20 * S, NOW), 'just now');
  assert.equal(relativeTime(NOW + 5 * M, NOW), 'in 5 minutes');
  assert.equal(relativeTime(NOW + H, NOW), 'in 1 hour');
  assert.equal(relativeTime(NOW + 30 * H, NOW), 'tomorrow');
  assert.equal(relativeTime(NOW + 3 * D, NOW), 'in 3 days');
});

test('relativeTime: missing or invalid input', () => {
  assert.equal(relativeTime(null, NOW), '');
  assert.equal(relativeTime(undefined, NOW), '');
  assert.equal(relativeTime('nope', NOW), '');
});

test('parseRoute: known routes', () => {
  assert.deepEqual(parseRoute(''), { name: 'list' });
  assert.deepEqual(parseRoute('#'), { name: 'list' });
  assert.deepEqual(parseRoute('#/'), { name: 'list' });
  assert.deepEqual(parseRoute('#/editors'), { name: 'editors' });
  assert.deepEqual(parseRoute('#/editors/'), { name: 'editors' });
  assert.deepEqual(parseRoute('#/edit/3f2a-11'), { name: 'edit', id: '3f2a-11' });
  assert.deepEqual(parseRoute('#/edit/a%20b'), { name: 'edit', id: 'a b' });
});

test('parseRoute: unknown or malformed routes', () => {
  assert.deepEqual(parseRoute('#/nope'), { name: 'notfound' });
  assert.deepEqual(parseRoute('#/edit/'), { name: 'notfound' });
  assert.deepEqual(parseRoute('#/edit/a/b'), { name: 'notfound' });
  assert.deepEqual(parseRoute('#/edit/%E0%A4%A'), { name: 'notfound' });
});

test('errorMessage: sign-in codes', () => {
  assert.match(errorMessage({ status: 400, code: 'invalid_code' }), /wrong or has expired/);
  assert.match(errorMessage({ status: 429, code: 'rate_limited' }), /Too many attempts/);
  assert.match(errorMessage({ status: 429 }), /Too many attempts/);
  assert.match(errorMessage({ status: 400, code: 'challenge_required' }), /security check/);
  assert.match(errorMessage({ status: 403, code: 'challenge_failed' }), /security check/);
  assert.match(errorMessage({ status: 503, code: 'challenge_unavailable' }), /unavailable/);
});

test('errorMessage: editor and article codes', () => {
  assert.match(errorMessage({ status: 409, code: 'exists' }), /already on the list/);
  assert.match(errorMessage({ status: 400, code: 'last_admin' }), /last admin/);
  assert.match(errorMessage({ status: 400, code: 'cannot_remove_self' }), /yourself/);
  assert.match(errorMessage({ status: 403, code: 'forbidden' }), /admin/);
  assert.equal(errorMessage({ status: 400, code: 'invalid_doc', messages: ['Enter a title.', 'Too long.'] }), 'Enter a title. Too long.');
});

test('errorMessage: network and unknown errors', () => {
  assert.match(errorMessage({ status: 0, code: 'network' }), /connection/);
  assert.match(errorMessage({ status: 500 }), /\(HTTP 500\)/);
  assert.match(errorMessage({ status: 418, code: 'teapot' }), /\(HTTP 418\)/);
  assert.match(errorMessage(new Error('boom')), /Something went wrong/);
});

test('error copy has no em dashes', () => {
  for (const m of Object.values(MESSAGES)) assert.ok(!m.includes('—'), m);
  assert.ok(!errorMessage({ status: 500 }).includes('—'));
});
