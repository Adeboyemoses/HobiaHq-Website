/**
 * POST /api/admin/articles/:id/publish   { expectedUpdatedAt, at? }   at: ISO-8601; future schedules, else now
 *   -> { ok, article, deploy: 'queued' | 'failed' | 'skipped' }
 *   422 blocked { blocking }, 400 invalid_at, 409 conflict | scheduled_live, 404 not_found
 */
import { json, readJson } from '../../../../../shared/http.js';
import { ConflictError } from '../../../../../shared/articles.js';
import { publishArticle, BlockedError, AtError, ScheduleLiveError } from '../../../../../shared/publishing.js';
import { queueDeploy } from '../../../../../shared/deploy.js';

export async function onRequestPost(context) {
  const { request, env, data, params } = context;
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'bad_request' }, 400);
  let article;
  try {
    article = await publishArticle(env, params.id, data.editor, { at: body.at, expectedUpdatedAt: body.expectedUpdatedAt });
  } catch (e) {
    if (e instanceof BlockedError) return json({ ok: false, error: 'blocked', blocking: e.blocking }, 422);
    if (e instanceof AtError) return json({ ok: false, error: 'invalid_at', message: e.message }, 400);
    if (e instanceof ScheduleLiveError) return json({ ok: false, error: 'scheduled_live', message: e.message }, 409);
    if (e instanceof ConflictError) return json({ ok: false, error: 'conflict' }, 409);
    throw e;
  }
  if (!article) return json({ ok: false, error: 'not_found' }, 404);
  return json({ ok: true, article, deploy: await queueDeploy(context) });
}
