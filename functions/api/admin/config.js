/** GET /api/admin/config  public settings the sign-in page needs. */
import { json } from '../../../shared/http.js';

export async function onRequestGet({ env }) {
  return json({ ok: true, turnstileSiteKey: env.TURNSTILE_SITE_KEY || null });
}
