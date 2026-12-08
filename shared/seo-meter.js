// Pure length meter for search-result text. No DOM, no Node APIs: the admin bundle and the tests both import it.

export const TITLE_RANGE = { min: 30, max: 70 };
export const SUMMARY_RANGE = { min: 120, max: 160 };

/** Length after trimming and collapsing runs of whitespace, and whether that is short, good or long. */
export function meter(text, { min, max }) {
  const length = String(text ?? '').trim().replace(/\s+/g, ' ').length;
  return { length, state: length < min ? 'short' : length > max ? 'long' : 'good' };
}
