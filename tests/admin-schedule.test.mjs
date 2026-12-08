import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stillSchedulable, SCHEDULE_PASSED_MESSAGE, localToUtcIso, scheduleAt, formatScheduled, zoneLabel, toLocalInputs, SCHEDULE_PAST_MESSAGE } from '../admin-src/lib/time.js';

const LAGOS = 'Africa/Lagos', NY = 'America/New_York';

test('localToUtcIso: Lagos is UTC+1 all year', () => {
  assert.equal(localToUtcIso('2026-12-09', '09:00', LAGOS), '2026-12-09T08:00:00.000Z');
  assert.equal(localToUtcIso('2026-07-09', '00:30', LAGOS), '2026-07-08T23:30:00.000Z');
});

test('localToUtcIso: New York across the DST changes of 2026', () => {
  assert.equal(localToUtcIso('2026-03-07', '12:00', NY), '2026-03-07T17:00:00.000Z', 'EST, UTC-5');
  assert.equal(localToUtcIso('2026-03-09', '12:00', NY), '2026-03-09T16:00:00.000Z', 'EDT, UTC-4');
  assert.equal(localToUtcIso('2026-11-01', '12:00', NY), '2026-11-01T17:00:00.000Z', 'EST again after the fall change');
  assert.equal(localToUtcIso('2026-10-31', '12:00', NY), '2026-10-31T16:00:00.000Z');
});

test('localToUtcIso: a time skipped by the spring change is rejected, a repeated time picks one instant', () => {
  assert.equal(localToUtcIso('2026-03-08', '02:30', NY), null);
  const repeated = localToUtcIso('2026-11-01', '01:30', NY);
  assert.ok(repeated === '2026-11-01T05:30:00.000Z' || repeated === '2026-11-01T06:30:00.000Z');
});

test('localToUtcIso: empty, malformed, impossible and unknown-zone input is rejected', () => {
  for (const [d, t] of [['', '09:00'], ['2026-12-09', ''], [undefined, undefined], ['09/12/2026', '09:00'], ['2026-02-30', '09:00'], ['2026-12-09', '25:00'], ['2026-12-09', '09:60']]) {
    assert.equal(localToUtcIso(d, t, LAGOS), null, `${d} ${t}`);
  }
  assert.equal(localToUtcIso('2026-12-09', '09:00', 'Not/AZone'), null);
});

test('scheduleAt: needs both fields, rejects the past and under a minute ahead, accepts a minute or more', () => {
  const now = Date.parse('2026-12-09T08:00:00Z');   // 09:00 in Lagos
  assert.deepEqual(scheduleAt('', '', LAGOS, now), { ok: false, message: 'Choose a date and a time.' });
  assert.equal(scheduleAt('2026-12-09', '08:00', LAGOS, now).message, SCHEDULE_PAST_MESSAGE);
  assert.equal(SCHEDULE_PAST_MESSAGE, 'Choose a time in the future.');
  assert.equal(scheduleAt('2026-12-09', '09:00', LAGOS, now).message, SCHEDULE_PAST_MESSAGE, 'now itself');
  assert.equal(scheduleAt('2026-12-09', '09:01', LAGOS, now + 1).ok, false, 'a hair under a minute ahead')
  assert.equal(scheduleAt('2026-12-09', '09:01', LAGOS, now).ok, true, 'exactly a minute ahead')
  assert.equal(scheduleAt('2026-12-09', '09:01', LAGOS, now).ok, true);
  assert.equal(scheduleAt('2026-12-09', '09:01', LAGOS, now).iso, '2026-12-09T08:01:00.000Z');
  assert.equal(scheduleAt('2026-02-30', '09:00', LAGOS, now).ok, false);
});

test('formatScheduled and zoneLabel', () => {
  const at = Date.parse('2026-12-09T08:00:00Z');
  assert.equal(formatScheduled(at, LAGOS, Date.parse('2026-12-07T00:00:00Z')), 'Wed 9 Dec, 09:00 (Lagos time)');
  assert.equal(formatScheduled(at, NY, Date.parse('2026-12-07T00:00:00Z')), 'Wed 9 Dec, 03:00 (New York time)');
  assert.equal(formatScheduled(at, LAGOS, Date.parse('2027-01-02T00:00:00Z')), 'Wed 9 Dec 2026, 09:00 (Lagos time)', 'year shown when not the current one');
  assert.equal(zoneLabel('UTC'), 'UTC');
});

test('toLocalInputs round-trips with localToUtcIso', () => {
  const iso = '2026-12-09T08:00:00.000Z';
  const { date, time } = toLocalInputs(Date.parse(iso), LAGOS);
  assert.deepEqual({ date, time }, { date: '2026-12-09', time: '09:00' });
  assert.equal(localToUtcIso(date, time, LAGOS), iso);
});

test('zoneLabel: Etc/GMT zones show the real UTC offset (sign is inverted in the zone name)', () => {
  assert.equal(zoneLabel('Etc/GMT+5'), 'UTC-5');
  assert.equal(zoneLabel('Etc/GMT-5'), 'UTC+5');
  assert.equal(zoneLabel('Etc/GMT'), 'UTC');
  assert.equal(zoneLabel('Etc/UTC'), 'UTC');
  assert.equal(zoneLabel('America/New_York'), 'New York time');
});

test('stillSchedulable: needs about 30 seconds of lead at send time', () => {
  const now = 1_000_000_000_000;
  assert.equal(stillSchedulable(new Date(now + 60_000).toISOString(), now), true);
  assert.equal(stillSchedulable(new Date(now + 30_000).toISOString(), now), true);
  assert.equal(stillSchedulable(new Date(now + 29_999).toISOString(), now), false);
  assert.equal(stillSchedulable(new Date(now - 1).toISOString(), now), false);
  assert.equal(stillSchedulable('nope', now), false);
  assert.equal(SCHEDULE_PASSED_MESSAGE, 'That time has passed while saving. Choose a later time.');
});
