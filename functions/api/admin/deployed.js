/**
 * POST /api/admin/deployed   (Bearer BUILD_TOKEN, after a successful deploy)   body optional: { asOf: epoch ms }
 *   asOf is the export's generated_at, so only articles that were due when the build read the export go live.
 *   -> { marked: n }
 */
import { json, readJson } from '../../../shared/http.js';
import { markDeployed } from '../../../shared/publishing.js';

export async function onRequestPost({ request, env }) {
  const body = (await readJson(request)) || {};
  const asOf = body.asOf;
  if (asOf !== undefined && asOf !== null && !Number.isFinite(asOf)) return json({ ok: false, error: 'invalid_asOf' }, 400);
  return json({ marked: await markDeployed(env, Date.now(), asOf ?? undefined) });
}
