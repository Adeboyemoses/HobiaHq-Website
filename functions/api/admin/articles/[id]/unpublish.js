/**
 * POST /api/admin/articles/:id/unpublish   -> { ok, article, deploy: 'queued' | 'failed' | 'skipped' }
 *   A draft with nothing published is left alone and no deploy is triggered ('skipped').
 */
import { json } from '../../../../../shared/http.js';
import { getArticle, ConflictError } from '../../../../../shared/articles.js';
import { unpublishArticle } from '../../../../../shared/publishing.js';
import { queueDeploy } from '../../../../../shared/deploy.js';

export async function onRequestPost(context) {
  const { env, data, params } = context;
  const before = await getArticle(env, params.id);
  if (!before) return json({ ok: false, error: 'not_found' }, 404);
  if (before.status === 'draft' && !before.live) return json({ ok: true, article: before, deploy: 'skipped' });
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
