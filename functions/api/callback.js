/**
 * Cloudflare Pages Function - /api/callback
 *
 * Step 2 of signing in to /admin. GitHub sends the editor back here with a one-time code.
 * This swaps the code for an access token and hands it to the admin window that opened the pop-up.
 * The token is only ever posted to this site's own address.
 */
const page = (origin, status, payload) => new Response(`<!doctype html><html><head><meta charset="utf-8"><title>Signing in</title></head><body><p>${status === 'success' ? 'Signed in. You can close this window.' : 'Sign-in failed. Close this window and try again.'}</p><script>
(function () {
  var origin = ${JSON.stringify(origin)};
  var message = 'authorization:github:${status}:' + ${JSON.stringify(JSON.stringify(payload))};
  function receive(e) {
    if (e.origin !== origin) return;
    window.opener.postMessage(message, origin);
    window.removeEventListener('message', receive, false);
  }
  if (!window.opener) return;
  window.addEventListener('message', receive, false);
  window.opener.postMessage('authorizing:github', origin);
})();
</script></body></html>`, { status: status === 'success' ? 200 : 400, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': 'hobia_oauth=; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=0' } });

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const origin = url.origin;
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookie = (request.headers.get('Cookie') || '').split(/;\s*/).find(c => c.startsWith('hobia_oauth='));
  const expected = cookie ? cookie.slice('hobia_oauth='.length) : '';

  if (!code || !state || !expected || state !== expected) return page(origin, 'error', { error: 'state_mismatch' });
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return page(origin, 'error', { error: 'not_configured' });

  let data = {};
  try {
    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'hobiahq-admin' },
      body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${origin}/api/callback` })
    });
    data = await res.json();
  } catch (err) {
    console.error('github token exchange failed', err);
    return page(origin, 'error', { error: 'github_unreachable' });
  }
  if (!data.access_token) {
    console.warn('github refused the code', data.error);
    return page(origin, 'error', { error: data.error || 'no_token' });
  }
  return page(origin, 'success', { token: data.access_token, provider: 'github' });
}
