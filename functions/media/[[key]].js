/*
 * GET/HEAD /media/<key>: public images. No D1: an image must load even when the database is down.
 * A well-formed key whose object exists in MEDIA with an image content type is served. Only storeImage
 * writes to MEDIA, after checking the magic bytes, and it records the content type on the object.
 * GETs go through the Workers cache (skipped where `caches` does not exist, as in the tests).
 */
import { KEY_RE } from '../../shared/media.js';

const SERVABLE = new Set(['image/webp', 'image/jpeg', 'image/png']);

const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

const common = (key) => ({
  'Cache-Control': 'public, max-age=31536000, immutable',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'",
  ETag: `"${key}"`
});

/** True when an If-None-Match header names this ETag (weak or strong), or is "*". */
function etagMatches(header, etag) {
  if (!header) return false;
  if (header.trim() === '*') return true;
  return header.split(',').some((t) => t.trim().replace(/^W\//, '') === etag);
}

const edgeCache = () => (typeof caches !== 'undefined' && caches && caches.default ? caches.default : null);

async function serve({ request, env, params, waitUntil }, withBody) {
  const parts = Array.isArray(params && params.key) ? params.key : [params && params.key];
  if (parts.length !== 1 || typeof parts[0] !== 'string') return notFound();
  const key = parts[0];
  if (!KEY_RE.test(key)) return notFound();

  const cache = withBody ? edgeCache() : null;
  if (cache) {
    const hit = await cache.match(request);
    if (hit) return hit;
  }

  // A conditional request still checks the object exists, so a forged If-None-Match never turns a 404 into a 304.
  const conditional = etagMatches(request.headers.get('If-None-Match'), `"${key}"`);
  const obj = withBody && !conditional ? await env.MEDIA.get(key) : await env.MEDIA.head(key);
  if (!obj) return notFound();
  const type = obj.httpMetadata && obj.httpMetadata.contentType;
  if (!SERVABLE.has(type)) return notFound();
  if (conditional) return new Response(null, { status: 304, headers: common(key) });

  const response = new Response(withBody ? obj.body : null, {
    headers: { ...common(key), 'Content-Type': type, 'Content-Length': String(obj.size) }
  });
  if (cache) {
    const put = cache.put(request, response.clone()).catch((e) => console.error(`media cache put failed: ${e?.message || e}`));
    if (typeof waitUntil === 'function') waitUntil(put);
    else await put;
  }
  return response;
}

export const onRequestGet = (ctx) => serve(ctx, true);
export const onRequestHead = (ctx) => serve(ctx, false);
