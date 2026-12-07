/*
 * api(path, { method, body }) for the admin API. Adds the CSRF header to
 * every request, parses JSON, and throws an ApiError (status, code, messages)
 * on any non-2xx answer (err.data keeps the whole payload). A 401 also calls the unauthorized handler, which
 * main.js points at the sign-in view.
 */
export class ApiError extends Error {
  constructor(status, code, messages, data = null) {
    super(code || `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || null;
    this.messages = messages || null;
    this.data = data;   // the whole error payload: message (invalid_slug), blocking (422), ...
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(path, { method = 'GET', body, quiet401 = false } = {}) {
  const headers = { 'X-Hobia-Admin': '1', Accept: 'application/json' };
  const init = { method, headers, credentials: 'same-origin' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return send(path, init, quiet401);
}

/** Uploads one processed image (the raw bytes, not JSON). Resolves { ok, key, url }; throws ApiError like api(). */
export function uploadImage(blob, { quiet401 = false } = {}) {
  const headers = { 'X-Hobia-Admin': '1', Accept: 'application/json', 'Content-Type': blob.type };
  return send('/api/admin/media', { method: 'POST', headers, body: blob, credentials: 'same-origin' }, quiet401);
}

async function send(path, init, quiet401) {
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, 'network');
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty or non-JSON body */ }
  if (!res.ok) {
    const err = new ApiError(res.status, data?.error, data?.messages, data);
    if (res.status === 401 && !quiet401) onUnauthorized(err);
    throw err;
  }
  return data;
}
