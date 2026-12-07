/** POST /api/admin/verify  { email, code }  sets the session cookie. */
import { verifyLoginCode, sessionCookie } from '../../../shared/auth.js';
import { json, readJson } from '../../../shared/http.js';

export async function onRequestPost({ request, env }) {
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'invalid_json' }, 400);

  const result = await verifyLoginCode(env, body.email, body.code);
  if (!result.ok) return json({ ok: false, error: 'invalid_code' }, 400);

  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(result.token) });
}
