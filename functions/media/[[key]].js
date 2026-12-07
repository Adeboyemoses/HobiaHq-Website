/* GET/HEAD /media/<key>: public, only keys registered in the `media` table. */
import { KEY_RE } from '../../shared/media.js';

const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

async function serve({ request, env, params }, withBody) {
  const parts = Array.isArray(params && params.key) ? params.key : [params && params.key];
  if (parts.length !== 1 || typeof parts[0] !== 'string') return notFound();
  const key = parts[0];
  if (!KEY_RE.test(key)) return notFound();

  const row = await env.DB.prepare('SELECT type, size FROM media WHERE key = ?').bind(key).first();
  if (!row) return notFound();
  const obj = withBody ? await env.MEDIA.get(key) : await env.MEDIA.head(key);
  if (!obj) return notFound();

  return new Response(withBody ? obj.body : null, {
    headers: {
      'Content-Length': String(row.size),
      'Content-Type': row.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      ETag: `"${key}"`
    }
  });
}

export const onRequestGet = (ctx) => serve(ctx, true);
export const onRequestHead = (ctx) => serve(ctx, false);
