/**
 * POST /api/admin/articles/:id/unpublish   -> { ok, article, deploy: 'queued' | 'failed' | 'skipped' }
 */
import { json } from '../../../../../shared/http.js';
import { ConflictError } from '../../../../../shared/articles.js';
import { unpublishArticle } from '../../../../../shared/publishing.js';
import { queueDeploy } from '../../../../../shared/deploy.js';

export async function onRequestPost(context) {
  const { env, data, params } = context;
  let article;
  try {
    article = await unpublishArticle(env, params.id, data.editor);
  } catch (e) {
    if (e instanceof ConflictError) return json({ ok: false, error: 'conflict' }, 409);
    throw e;
  }
  if (!article) return json({ ok: false, error: 'not_found' }, 404);
  return json({ ok: true, article, deploy: await queueDeploy(context) });
}
