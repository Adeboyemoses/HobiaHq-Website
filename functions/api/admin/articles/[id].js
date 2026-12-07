/**
 * GET    /api/admin/articles/:id    one article
 * PUT    /api/admin/articles/:id    save { doc, slug, expectedUpdatedAt, makeVersion }
 * DELETE /api/admin/articles/:id    delete a draft (refused while live)
 */
import { json, readJson } from '../../../../shared/http.js';
import { getArticle, saveArticle, deleteArticle, ConflictError, SlugError, DocError } from '../../../../shared/articles.js';

const notFound = () => json({ ok: false, error: 'not_found' }, 404);

export async function onRequestGet({ env, params }) {
  const article = await getArticle(env, params.id);
  return article ? json({ article }) : notFound();
}

export async function onRequestPut({ request, env, data, params }) {
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'bad_request' }, 400);
  try {
    const article = await saveArticle(env, params.id, {
      doc: body.doc, slug: body.slug, expectedUpdatedAt: body.expectedUpdatedAt, editor: data.editor, makeVersion: body.makeVersion === true
    });
    return article ? json({ ok: true, article }) : notFound();
  } catch (e) {
    if (e instanceof ConflictError) return json({ ok: false, error: 'conflict' }, 409);
    if (e instanceof SlugError) return json({ ok: false, error: 'invalid_slug', message: e.message }, 400);
    if (e instanceof DocError) return json({ ok: false, error: 'invalid_doc', messages: e.messages }, 400);
    throw e;
  }
}

export async function onRequestDelete({ env, params }) {
  const article = await getArticle(env, params.id);
  if (!article) return notFound();
  if (article.live) return json({ ok: false, error: 'live', message: 'Unpublish the article before deleting it.' }, 409);
  return (await deleteArticle(env, params.id)) ? json({ ok: true }) : json({ ok: false, error: 'live' }, 409);
}
