/* POST /api/admin/media: raw image bytes, Content-Type is the claimed type. */
import { json } from '../../../shared/http.js';
import { storeImage, MediaError, MAX_BYTES } from '../../../shared/media.js';

export async function onRequestPost({ request, env, data }) {
  const editor = data && data.editor;
  if (!editor) return json({ ok: false, error: 'unauthorized' }, 401);

  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > MAX_BYTES) return json({ ok: false, error: 'too_large' }, 413);

  try {
    const bytes = await request.arrayBuffer();
    const { key, url } = await storeImage(env, editor, bytes, request.headers.get('Content-Type'));
    return json({ ok: true, key, url });
  } catch (e) {
    if (e instanceof MediaError) return json({ ok: false, error: e.code }, e.code === 'too_large' ? 413 : 400);
    throw e;
  }
}
