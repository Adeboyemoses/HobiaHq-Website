/**
 * Guards every /api/admin/* route.
 *
 *   login, verify, config, logout   open (no session)
 *   export, due                     session, or Authorization: Bearer <BUILD_TOKEN>
 *   deployed                        Authorization: Bearer <BUILD_TOKEN> only (it marks scheduled articles live)
 *   everything else                 session
 *
 * Every non-GET request without a build token also needs X-Hobia-Admin: 1
 * (CSRF: a cross-site form cannot set a custom header).
 * Sets context.data.editor to { email, name, role } or null.
 */
import { getSession, safeEqual } from '../../../shared/auth.js';
import { json } from '../../../shared/http.js';

const OPEN = new Set(['login', 'verify', 'config', 'logout']);
const BUILD = new Set(['export', 'deployed', 'due']);
const BUILD_ONLY = new Set(['deployed']);

export async function onRequest(context) {
  const { request, env, next } = context;
  context.data = context.data || {};
  context.data.editor = null;

  const route = new URL(request.url).pathname.replace(/^\/api\/admin\/?/, '').split('/')[0];

  if (BUILD.has(route) && buildTokenOk(env, request)) return next();
  if (BUILD_ONLY.has(route)) return json({ ok: false, error: 'unauthorized' }, 401);

  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && request.headers.get('X-Hobia-Admin') !== '1') {
    return json({ ok: false, error: 'csrf' }, 403);
  }

  if (OPEN.has(route)) return next();

  const editor = await getSession(env, request);
  if (!editor) return json({ ok: false, error: 'unauthorized' }, 401);
  context.data.editor = editor;
  return next();
}

function buildTokenOk(env, request) {
  const expected = String(env.BUILD_TOKEN || '');
  if (!expected) return false;
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return false;
  return safeEqual(header.slice(7).trim(), expected);
}
