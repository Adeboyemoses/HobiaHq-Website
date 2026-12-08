/**
 * POST /api/admin/deployed   (Bearer BUILD_TOKEN only, never a session; after a successful deploy)   { asOf: epoch ms }   (required)
 *   asOf is the export's generated_at, so only articles that were due when the build read the export go live.
 *   -> { marked: n }; 400 asof_required when asOf is missing or not a number
 */
import { json, readJson } from '../../../shared/http.js';
import { markDeployed } from '../../../shared/publishing.js';

export async function onRequestPost({ request, env }) {
  const asOf = ((await readJson(request)) || {}).asOf;
  if (!Number.isFinite(asOf)) return json({ ok: false, error: 'asof_required' }, 400);
  return json({ marked: await markDeployed(env, Date.now(), asOf) });
}
