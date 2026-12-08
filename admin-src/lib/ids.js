/* Article ids are UUIDs (crypto.randomUUID on the server). Anything else never reaches an API path. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isArticleId = (id) => typeof id === 'string' && UUID_RE.test(id);

/** /api/admin/articles/<id>[/<action>], with the id validated and encoded. */
export function articleApi(id, action = '') {
  if (!isArticleId(id)) throw new Error('invalid article id');
  return `/api/admin/articles/${encodeURIComponent(id)}${action ? `/${action}` : ''}`;
}
