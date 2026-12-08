/* Relative time for the article list: "2 hours ago", "in 3 days", or a date after a week. */
const MINUTE = 60 * 1000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

export function formatDate(ms) {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function relativeTime(ms, now = Date.now()) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const diff = now - ms, future = diff < 0, abs = Math.abs(diff);
  if (abs < 45 * 1000) return 'just now';
  if (abs >= 7 * DAY) return formatDate(ms);
  let text;
  if (abs < HOUR) text = plural(Math.max(1, Math.round(abs / MINUTE)), 'minute');
  else if (abs < DAY) text = plural(Math.floor(abs / HOUR), 'hour');
  else if (abs < 2 * DAY) return future ? 'tomorrow' : 'yesterday';
  else text = plural(Math.floor(abs / DAY), 'day');
  return future ? `in ${text}` : `${text} ago`;
}

/* ---- Scheduling: the writer picks a date and time in their own time zone; the server wants UTC. ----
 * The time zone is always passed in (the editor uses Intl's resolved zone) so these stay deterministic in tests. */
export const MIN_LEAD_MS = MINUTE;   // a scheduled time must be at least a minute ahead
export const SCHEDULE_PAST_MESSAGE = 'Choose a time in the future.';

const PART_KEYS = ['year', 'month', 'day', 'hour', 'minute', 'second'];

function zoneParts(ms, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const out = {};
  for (const p of fmt.formatToParts(new Date(ms))) if (PART_KEYS.includes(p.type)) out[p.type] = Number(p.value);
  return out;
}

/* The zone's offset from UTC at an instant, in ms (Lagos is +1 hour, New York -5 or -4). */
function zoneOffset(ms, timeZone) {
  const p = zoneParts(ms, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/* "2026-12-09" + "09:00" in a zone -> UTC ISO string, or null when empty, malformed, or the time does not exist there. */
export function localToUtcIso(date, time, timeZone) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || ''), t = /^(\d{2}):(\d{2})$/.exec(time || '');
  if (!d || !t) return null;
  const [y, mo, da, hh, mi] = [d[1], d[2], d[3], t[1], t[2]].map(Number);
  const wall = Date.UTC(y, mo - 1, da, hh, mi);
  const check = new Date(wall);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== da || hh > 23 || mi > 59) return null;
  try {
    let guess = wall - zoneOffset(wall, timeZone);
    guess = wall - zoneOffset(guess, timeZone);   // the offset at the answer, in case a clock change sits between
    const back = zoneParts(guess, timeZone);
    if (back.year !== y || back.month !== mo || back.day !== da || back.hour !== hh || back.minute !== mi) return null;   // skipped by a clock change
    return new Date(guess).toISOString();
  } catch { return null; }   // unknown time zone
}

/* Validates the picker values. { ok: true, iso } or { ok: false, message }. */
export function scheduleAt(date, time, timeZone, now = Date.now()) {
  if (!date || !time) return { ok: false, message: 'Choose a date and a time.' };
  const iso = localToUtcIso(date, time, timeZone);
  if (!iso) return { ok: false, message: 'That date or time is not valid in your time zone. Choose another.' };
  if (Date.parse(iso) < now + MIN_LEAD_MS) return { ok: false, message: SCHEDULE_PAST_MESSAGE };
  return { ok: true, iso };
}

/* "Lagos time", "New York time"; Etc/GMT+5 zones (POSIX sign is inverted) read as "UTC-5". */
export function zoneLabel(timeZone) {
  const tz = String(timeZone || 'UTC');
  if (/^Etc\/(UTC|GMT|UCT|Zulu|Universal)$/.test(tz)) return 'UTC';
  const etc = /^Etc\/GMT([+-])(\d{1,2})$/.exec(tz);
  if (etc) return `UTC${etc[1] === '+' ? '-' : '+'}${Number(etc[2])}`;
  const name = tz.split('/').pop().replace(/_/g, ' ');
  return name === 'UTC' ? 'UTC' : `${name} time`;
}

/* Re-check just before sending, after the save: the chosen instant must still be at least ~30 s ahead. */
export const SEND_LEAD_MS = 30 * 1000;
export const SCHEDULE_PASSED_MESSAGE = 'That time has passed while saving. Choose a later time.';
export function stillSchedulable(iso, now = Date.now()) {
  const t = Date.parse(iso);
  return Number.isFinite(t) && t - now >= SEND_LEAD_MS;
}

/* "Tue 9 Dec, 09:00 (Lagos time)"; the year is added when it is not the current one. */
export function formatScheduled(ms, timeZone, now = Date.now()) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))) parts[p.type] = p.value;
  const yearNow = zoneParts(now, timeZone).year;
  const year = Number(parts.year) === yearNow ? '' : ` ${parts.year}`;
  return `${parts.weekday} ${parts.day} ${parts.month}${year}, ${parts.hour}:${parts.minute} (${zoneLabel(timeZone)})`;
}

/* The date and time inputs' values for an instant, in a zone (to prefill when rescheduling). */
export function toLocalInputs(ms, timeZone) {
  const p = zoneParts(ms, timeZone), z = (n) => String(n).padStart(2, '0');
  return { date: `${p.year}-${z(p.month)}-${z(p.day)}`, time: `${z(p.hour)}:${z(p.minute)}` };
}
