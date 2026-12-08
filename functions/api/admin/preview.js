/**
 * POST /api/admin/preview { doc, slug } -> { html }. Renders the article markup; never touches the database.
 */
import { json, readJson } from '../../../shared/http.js';
import { validateDoc, validateSlug } from '../../../shared/article-rules.js';
import { articleMarkup } from '../../../shared/article-view.mjs';

export async function onRequestPost({ request }) {
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'bad_request' }, 400);
  const messages = validateDoc(body.doc);
  if (messages.length) return json({ ok: false, error: 'invalid_doc', messages }, 400);
  const slug = typeof body.slug === 'string' && !validateSlug(body.slug) ? body.slug : 'preview';
  return json({ html: articleMarkup(body.doc, { slug, draft: true }) });
}
