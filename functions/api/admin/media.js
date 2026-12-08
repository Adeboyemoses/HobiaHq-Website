/* POST /api/admin/media: raw image bytes, Content-Type is the claimed type. */
import { json } from '../../../shared/http.js';
import { storeImage, MediaError, MAX_BYTES } from '../../../shared/media.js';

class TooLarge extends Error {}

// Reads the body incrementally and stops as soon as the cap is exceeded.
async function readCapped(request) {
  if (!request.body) return new ArrayBuffer(0);
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw new TooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out.buffer;
}

export async function onRequestPost({ request, env, data }) {
  const editor = data && data.editor;
  if (!editor) return json({ ok: false, error: 'unauthorized' }, 401);

  // Advisory only: a missing or invalid header is "unknown", not 0.
  const header = request.headers.get('Content-Length');
  const declared = header === null || header.trim() === '' ? NaN : Number(header);
  if (Number.isFinite(declared) && declared > MAX_BYTES) return json({ ok: false, error: 'too_large' }, 413);

  let bytes;
  try {
    bytes = await readCapped(request);
  } catch (e) {
    if (e instanceof TooLarge) return json({ ok: false, error: 'too_large' }, 413);
    return json({ ok: false, error: 'bad_request' }, 400);
  }

  try {
    const { key, url } = await storeImage(env, editor, bytes, request.headers.get('Content-Type'));
    return json({ ok: true, key, url });
  } catch (e) {
    if (e instanceof MediaError) return json({ ok: false, error: e.code }, e.code === 'too_large' ? 413 : 400);
    throw e;
  }
}
