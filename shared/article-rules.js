// Pure article rules: no D1, no Node APIs, so the admin bundle can import this too.
import { meter, TITLE_RANGE, SUMMARY_RANGE } from './seo-meter.js';

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const COVER_KEY_RE = /^[a-f0-9]{64}\.(webp|jpe?g|png)$/;
const isDim = (v) => Number.isInteger(v) && v > 0 && v <= 10000;
export const LIMITS = { title: 200, description: 400, tags: 10, tag: 40, takeaways: 6, takeaway: 300, body: 200000, slug: 80 };

/** Error message, or null when the slug is fine. */
export function validateSlug(slug) {
  if (typeof slug !== 'string' || !slug) return 'Enter an address for the article.';
  if (slug.length > LIMITS.slug) return `Keep the address under ${LIMITS.slug + 1} characters.`;
  if (!SLUG_RE.test(slug)) return 'Use lowercase letters, numbers and single hyphens only.';
  if (slug === 'feed') return 'That address is reserved.';
  return null;
}

const isStr = (v) => typeof v === 'string';

/** Error message, or null when the canonical address is empty or a valid https address. */
export function validateCanonical(value) {
  const v = typeof value === 'string' ? value.trim() : value;
  if (v == null || v === '') return null;
  let ok = false;
  if (isStr(v) && v.length <= 2000) { try { ok = new URL(v).protocol === 'https:'; } catch { ok = false; } }
  return ok ? null : 'Use a full address that starts with https:// or leave this empty.';
}
const isDate = (v) => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) &&
  new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

/** Shape and length check for an ArticleDoc. Returns a list of messages (empty when valid). */
export function validateDoc(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['The article is missing.'];
  const m = [];
  const str = (k, max) => {
    if (!isStr(doc[k])) m.push(`${k} must be text.`);
    else if (doc[k].length > max) m.push(`${k} must be ${max} characters or fewer.`);
  };
  str('title', LIMITS.title); str('description', LIMITS.description); str('author', LIMITS.title); str('body', LIMITS.body);
  if (!isDate(doc.date)) m.push('date must look like YYYY-MM-DD.');
  const list = (k, maxItems, maxLen) => {
    if (!Array.isArray(doc[k])) return m.push(`${k} must be a list.`);
    if (doc[k].length > maxItems) m.push(`${k} can have at most ${maxItems} items.`);
    if (doc[k].some((t) => !isStr(t) || t.length > maxLen)) m.push(`Each item in ${k} must be text of ${maxLen} characters or fewer.`);
  };
  list('tags', LIMITS.tags, LIMITS.tag); list('takeaways', LIMITS.takeaways, LIMITS.takeaway);
  if (doc.cover !== null) {
    const c = doc.cover;
    const ok = c && typeof c === 'object' && !Array.isArray(c) && isStr(c.key) && COVER_KEY_RE.test(c.key) && isStr(c.alt) && c.alt.length <= 300 &&
      isDim(c.width) && isDim(c.height);
    if (!ok) m.push('cover must be empty or have a valid image key, alt text, and width and height (whole numbers up to 10000).');
  }
  if (doc.canonical !== null) {
    let ok = false;
    if (isStr(doc.canonical) && doc.canonical.length <= 2000) { try { ok = new URL(doc.canonical).protocol === 'https:'; } catch { ok = false; } }
    if (!ok) m.push('canonical must be an https address or empty.');
  }
  if (typeof doc.noindex !== 'boolean') m.push('noindex must be true or false.');
  return m;
}

/**
 * What every public article must have. The one rule set shared by checklist() (so publishArticle and the editor refuse)
 * and by build.mjs validateExport (so the build cannot reject what publishing accepted). [{ field, message }], empty when fine.
 */
export function publicArticleProblems(doc) {
  const p = [];
  const filled = (v) => isStr(v) && v.trim() !== '';
  if (!filled(doc?.title)) p.push({ field: 'title', message: 'Add a title.' });
  if (!filled(doc?.description)) p.push({ field: 'description', message: 'Add a summary (it appears in search results).' });
  if (!isDate(doc?.date)) p.push({ field: 'date', message: 'Add a real date (YYYY-MM-DD).' });
  return p;
}

/** Pre-publish checks. Blocking items stop a publish; warnings are advice. */
export function checklist(doc) {
  const required = publicArticleProblems(doc);
  const blocking = required.map((p) => p.message), warnings = [];
  const missing = new Set(required.map((p) => p.field));
  const body = String(doc?.body ?? '');
  if (!doc?.cover) blocking.push('Add a cover image.');
  else if (!String(doc.cover.alt ?? '').trim()) blocking.push('Add a description (alt text) for the cover image.');
  for (const m of body.matchAll(/!\[([^\]]*)\](?=[(\[])/g)) {
    if (!m[1].trim()) { blocking.push('An image in the article has no description (alt text).'); break; }
  }
  const sum = meter(doc?.description, SUMMARY_RANGE);
  if (sum.state === 'short' && !missing.has('description')) warnings.push(`The summary is a bit short. Aim for ${SUMMARY_RANGE.min} to ${SUMMARY_RANGE.max} characters.`);
  if (sum.state === 'long') warnings.push(`The summary is a bit long and may be cut off in search results. Aim for ${SUMMARY_RANGE.min} to ${SUMMARY_RANGE.max} characters.`);
  const ttl = meter(doc?.title, TITLE_RANGE);
  if (ttl.state === 'short' && !missing.has('title')) warnings.push(`The title is a bit short. Aim for ${TITLE_RANGE.min} to ${TITLE_RANGE.max} characters.`);
  if (ttl.state === 'long') warnings.push(`The title is over ${TITLE_RANGE.max} characters and may be cut off in search results.`);
  if (!doc?.tags?.length) warnings.push('Add at least one topic.');
  if (!doc?.takeaways?.length) warnings.push('Add some "In short" points.');
  return { blocking, warnings };
}
