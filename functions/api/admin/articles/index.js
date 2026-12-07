/**
 * GET  /api/admin/articles          list summaries
 * POST /api/admin/articles          create a draft { title }
 */
import { json, readJson } from '../../../../shared/http.js';
import { listArticles, createArticle, DocError } from '../../../../shared/articles.js';

export async function onRequestGet({ env }) {
  return json({ articles: await listArticles(env) });
}

export async function onRequestPost({ request, env, data }) {
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'bad_request' }, 400);
  try {
    return json({ ok: true, article: await createArticle(env, data.editor, { title: body.title }) });
  } catch (e) {
    if (e instanceof DocError) return json({ ok: false, error: 'invalid_doc', messages: e.messages }, 400);
    throw e;
  }
}
