/**
 * Cloudflare Pages Function - /api/auth
 *
 * Step 1 of signing in to /admin. Sends the editor to GitHub to approve access.
 *
 * Secrets (Pages > Settings > Variables and Secrets):
 *   GITHUB_CLIENT_ID       from the GitHub OAuth App
 *   GITHUB_CLIENT_SECRET   from the GitHub OAuth App (used in /api/callback)
 *   GITHUB_SCOPE           optional. "repo" (default) for a private repository,
 *                          "public_repo" if the repository is public.
 */
export async function onRequestGet({ request, env }) {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return new Response('Admin sign-in is not set up yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in Cloudflare Pages.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  const origin = new URL(request.url).origin;
  const state = crypto.randomUUID();
  const go = new URL('https://github.com/login/oauth/authorize');
  go.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
  go.searchParams.set('redirect_uri', `${origin}/api/callback`);
  go.searchParams.set('scope', env.GITHUB_SCOPE || 'repo');
  go.searchParams.set('state', state);
  return new Response(null, {
    status: 302,
    headers: {
      Location: go.toString(),
      'Cache-Control': 'no-store',
      // The callback checks this value, so a sign-in can only finish in the browser that started it.
      'Set-Cookie': `hobia_oauth=${state}; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=600`
    }
  });
}
