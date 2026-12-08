/**
 * GET /api/admin/export   (session or Bearer BUILD_TOKEN)
 *   -> { generated_at: epoch ms, articles: [ArticleDoc & {slug, updated}], redirects: [{from, to}] }
 */
import { json } from '../../../shared/http.js';
import { buildExport } from '../../../shared/publishing.js';

export async function onRequestGet({ env }) {
  return json(await buildExport(env, new Date()));
}
