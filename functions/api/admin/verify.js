/** POST /api/admin/verify  { email, code }  sets the session cookie. */
import { verifyLoginCode, sessionCookie, rateLimit } from '../../../shared/auth.js';
import { json, readJson } from '../../../shared/http.js';

export const VERIFY_PER_IP_PER_HOUR = 30;

export async function onRequestPost({ request, env }) {
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'invalid_json' }, 400);

  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await rateLimit(env, `verify-ip:${ip}`, VERIFY_PER_IP_PER_HOUR, 3600 * 1000))) {
    return json({ ok: false, error: 'rate_limited' }, 429);
  }

  const result = await verifyLoginCode(env, body.email, body.code);
  if (!result.ok) return json({ ok: false, error: 'invalid_code' }, 400);

  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(result.token) });
}
