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
