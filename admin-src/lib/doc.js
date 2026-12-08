/* Mapping between an ArticleDoc and the editor form, plus the small rules the fields follow. */
import { LIMITS, validateCanonical } from '../../shared/article-rules.js';

/** Same rule as slugify in shared/render.mjs (copied so the admin bundle does not pull in marked). */
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const autoSlug = (title) => slugify(String(title ?? '')).slice(0, LIMITS.slug).replace(/-+$/, '') || 'untitled';

/** The address follows the title until the editor edits it, and never once the article has been published. */
export class SlugFollow {
  constructor({ slug, title, published }) {
    this.following = !published && slug === autoSlug(title);
  }
  /** New slug for a title change, or null when not following. */
  onTitle(title) { return this.following ? autoSlug(title) : null; }
  onSlug(slug) { this.following = false; return slug; }
}

/** Adds comma-separated topics. Returns { list, error } where error explains anything left out. */
export function addTopics(list, raw) {
  const out = [...list];
  let error = null;
  for (const part of String(raw ?? '').split(',')) {
    const t = part.trim().replace(/\s+/g, ' ');
    if (!t) continue;
    if (t.length > LIMITS.tag) { error = `Keep each topic to ${LIMITS.tag} characters or fewer.`; continue; }
    if (out.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
    if (out.length >= LIMITS.tags) { error = `An article can have up to ${LIMITS.tags} topics.`; break; }
    out.push(t);
  }
  return { list: out, error };
}

/** Author choices: each editor's name, then Hobia, then the current value if it is not already there. */
export function authorOptions(editors, current) {
  const names = [];
  for (const e of editors || []) {
    const n = String(e?.name ?? '').trim();
    if (n && !names.includes(n)) names.push(n);
  }
  if (!names.includes('Hobia')) names.push('Hobia');
  if (current && !names.includes(current)) names.push(current);
  return names;
}

/** The parts of a doc the form edits. */
export function formFromDoc(doc) {
  return {
    title: String(doc?.title ?? ''), description: String(doc?.description ?? ''), date: String(doc?.date ?? ''),
    author: String(doc?.author ?? ''), tags: [...(doc?.tags ?? [])], takeaways: [...(doc?.takeaways ?? [])],
    canonical: String(doc?.canonical ?? ''), noindex: doc?.noindex === true
  };
}

/**
 * The canonical address as typed (trimmed, empty means none). It is not checked here: the editor refuses to send
 * a doc whose canonical is invalid (see validateCanonical), so a typo is kept on screen but never overwrites a saved value.
 */
function canonicalFrom(base, form) {
  if (typeof form.canonical !== 'string') return base?.canonical ?? null;
  return form.canonical.trim() || null;
}

/** A full ArticleDoc from the loaded doc (keeps cover, canonical, noindex) plus the form and the body. */
export function docFromForm(base, form, body) {
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    date: form.date,
    author: form.author,
    tags: [...form.tags],
    takeaways: form.takeaways.map((t) => t.trim()).filter(Boolean),
    body: String(body ?? ''),
    cover: base?.cover ?? null,
    canonical: canonicalFrom(base, form),
    noindex: typeof form.noindex === 'boolean' ? form.noindex : typeof base?.noindex === 'boolean' ? base.noindex : false
  };
}

export const sameDoc = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The doc to send to the server. An invalid typed canonical is swapped for the stored one (the last value the
 * server returned), so everything else still saves and the stored value is neither erased nor changed.
 */
export function sendableDoc(doc, storedCanonical) {
  return validateCanonical(doc.canonical) ? { ...doc, canonical: storedCanonical ?? null } : doc;
}
