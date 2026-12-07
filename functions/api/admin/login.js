/**
 * POST /api/admin/login  { email, cf-turnstile-response }
 *
 * Always answers { ok: true } once past Turnstile and the rate limit, so
 * the response never says whether the address is on the editors list.
 * The lookup and the email run after the response.
 *
 * Unlike the contact form, Turnstile is mandatory here: without
 * TURNSTILE_SECRET the handler refuses (503) except when ENVIRONMENT is dev.
 */
import { verifyTurnstile, TURNSTILE_STATUS } from '../../../shared/turnstile.js';
import { requestLoginCode, rateLimit } from '../../../shared/auth.js';
import { json, readJson } from '../../../shared/http.js';

const PER_HOUR = 5;

export async function onRequestPost({ request, env, waitUntil }) {
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'invalid_json' }, 400);

  if (!env.TURNSTILE_SECRET && env.ENVIRONMENT !== 'dev') {
    console.error('admin login refused: TURNSTILE_SECRET is not set');
    return json({ ok: false, error: 'challenge_unavailable' }, 503);
  }
  const ip = request.headers.get('cf-connecting-ip');
  const challenge = await verifyTurnstile(env, body['cf-turnstile-response'], ip);
  if (!challenge.ok) {
    return json({ ok: false, error: challenge.error }, TURNSTILE_STATUS[challenge.error]);
  }

  if (!(await rateLimit(env, `login:${ip || 'unknown'}`, PER_HOUR, 3600 * 1000))) {
    return json({ ok: false, error: 'rate_limited' }, 429);
  }

  const work = requestLoginCode(env, body.email, ip).catch((err) => console.error('login code request failed', err));

  if (typeof waitUntil === 'function') waitUntil(work);
  else await work;

  return json({ ok: true });
}
