/** POST /api/admin/logout  ends the session and clears the cookie. */
import { destroySession, sessionCookie } from '../../../shared/auth.js';
import { json } from '../../../shared/http.js';

export async function onRequestPost({ request, env }) {
  await destroySession(env, request);
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(null) });
}
