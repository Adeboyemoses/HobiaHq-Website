/*
 * Link and image rules for the editor. isAllowedHref mirrors safeHref in shared/render.mjs:
 * http:, https:, mailto:, a leading "/" (not "//" or "/\") and "#". Anything else is refused.
 */
const clean = (s) => String(s ?? '').replace(/[\u0000- \u007f-\u009f]/g, '');

export function isAllowedHref(href) {
  const h = clean(href);
  if (/^(https?:|mailto:)/i.test(h)) return true;
  if (h.startsWith('/')) return !/^\/[/\\]/.test(h);
  return h.startsWith('#');
}

/** What an editor typed into the link box, made safe: a URL string, or null when refused. */
export function normalizeLink(input) {
  const raw = String(input ?? '').trim();
  if (!raw || /\s/.test(raw)) return null;
  if (clean(raw) !== raw) return null;
  if (/^https?:/i.test(raw)) {
    try { return new URL(raw).host ? raw : null; } catch { return null; }
  }
  if (/^mailto:[^@\s]+@[^@\s]+$/i.test(raw)) return raw;
  if (raw.startsWith('/') || raw.startsWith('#')) return isAllowedHref(raw) ? raw : null;
  // "example.com/page" or "www.example.com": a bare domain gets https.
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(?::\d+)?([/?#].*)?$/i.test(raw)) {
    try { return new URL(`https://${raw}`).host ? `https://${raw}` : null; } catch { return null; }
  }
  return null;
}

/** Only images uploaded to /media (content-hashed keys) may live in a body; pasted outside images are dropped. */
export const isMediaSrc = (src) => /^\/media\/[a-f0-9]{64}\.(webp|jpe?g|png)(\?w=\d{1,5}&h=\d{1,5})?$/.test(String(src ?? ''));
