/**
 * Cloudflare Turnstile check. Passes when TURNSTILE_SECRET is unset, so
 * local and preview setups work without a widget. Fails closed when
 * Cloudflare cannot be reached: letting everything through during an
 * outage would let a bot turn that outage into an open door.
 */

export async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return { ok: true };
  token = String(token || '');
  if (!token) return { ok: false, error: 'challenge_required' };

  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);

  let outcome;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',
      { method: 'POST', body: form });
    outcome = await res.json();
  } catch (err) {
    console.error('turnstile unreachable', err);
    return { ok: false, error: 'challenge_unavailable' };
  }
  if (!outcome || !outcome.success) {
    console.warn('turnstile rejected', outcome && outcome['error-codes']);
    return { ok: false, error: 'challenge_failed' };
  }
  return { ok: true };
}

/* HTTP status for each Turnstile error, shared by every form handler. */
export const TURNSTILE_STATUS = {
  challenge_required: 400,
  challenge_failed: 403,
  challenge_unavailable: 503
};
