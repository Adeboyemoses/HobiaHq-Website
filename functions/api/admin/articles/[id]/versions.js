/**
 * GET /api/admin/articles/:id/versions              list { versions: [{id, kind, created_at, created_by}] }
 * GET /api/admin/articles/:id/versions?version=<id> one version { doc }
 */
import { json } from '../../../../../shared/http.js';
import { getArticle, listVersions, getVersion } from '../../../../../shared/articles.js';

export async function onRequestGet({ request, env, params }) {
  if (!(await getArticle(env, params.id))) return json({ ok: false, error: 'not_found' }, 404);
  const v = new URL(request.url).searchParams.get('version');
  if (v === null) return json({ versions: await listVersions(env, params.id) });
  const doc = /^\d+$/.test(v) ? await getVersion(env, params.id, v) : null;
  return doc ? json({ doc }) : json({ ok: false, error: 'not_found' }, 404);
}
