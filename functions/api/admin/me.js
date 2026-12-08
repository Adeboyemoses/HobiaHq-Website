/** GET /api/admin/me  the signed-in editor (set by the middleware). */
import { json } from '../../../shared/http.js';

export async function onRequestGet({ data }) {
  return json({ ok: true, editor: data.editor });
}
