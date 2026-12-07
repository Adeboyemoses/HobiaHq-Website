/**
 * POST /api/admin/articles/:id/restore   { versionId, expectedUpdatedAt, keepCurrent? }
 *   Loads the version into the working copy only; the live copy changes at the next publish.
 *   -> { ok, article }; 409 conflict, 404 not_found
 */
import { json, readJson } from '../../../../../shared/http.js';
import { ConflictError } from '../../../../../shared/articles.js';
import { restoreVersion } from '../../../../../shared/publishing.js';

export async function onRequestPost({ request, env, data, params }) {
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'bad_request' }, 400);
  try {
    const article = await restoreVersion(env, params.id, body.versionId, data.editor, body.expectedUpdatedAt, { keepCurrent: body.keepCurrent === true });
    return article ? json({ ok: true, article }) : json({ ok: false, error: 'not_found' }, 404);
  } catch (e) {
    if (e instanceof ConflictError) return json({ ok: false, error: 'conflict' }, 409);
    throw e;
  }
}
