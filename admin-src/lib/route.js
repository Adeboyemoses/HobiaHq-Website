/* Hash routes: #/ (articles), #/editors, #/edit/<id>. */
export function parseRoute(hash) {
  const path = String(hash || '').replace(/^#/, '').replace(/^\/+/, '').replace(/\/+$/, '');
  if (path === '') return { name: 'list' };
  if (path === 'editors') return { name: 'editors' };
  const m = /^edit\/([^/]+)$/.exec(path);
  if (m) {
    try { return { name: 'edit', id: decodeURIComponent(m[1]) }; } catch { return { name: 'notfound' }; }
  }
  return { name: 'notfound' };
}

export const editHref = (id) => `#/edit/${encodeURIComponent(id)}`;
