/**
 * GET /api/admin/due   (Bearer BUILD_TOKEN, from the scheduling cron)   -> { due: n }
 */
import { json } from '../../../shared/http.js';
import { dueCount } from '../../../shared/publishing.js';

export async function onRequestGet({ env }) {
  return json({ due: await dueCount(env, Date.now()) });
}
