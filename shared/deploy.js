// Deploy trigger: a GitHub workflow_dispatch of deploy.yml on main. Never throws.

export const deployConfigured = (env) => Boolean(env.GITHUB_DEPLOY_TOKEN && env.GITHUB_REPO);

export const DEPLOY_TIMEOUT_MS = 10000;

/**
 * Starts a deploy. Resolves true on a 2xx from GitHub, false otherwise (a 401 means the token expired or was revoked).
 * Gives up after timeoutMs. The token is never logged.
 */
export async function triggerDeploy(env, { timeoutMs = DEPLOY_TIMEOUT_MS } = {}) {
  if (!deployConfigured(env)) {
    console.error('Deploy not triggered: GITHUB_DEPLOY_TOKEN or GITHUB_REPO is not set.');
    return false;
  }
  const url = `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/deploy.yml/dispatches`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GITHUB_DEPLOY_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'hobia-insights-admin',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ref: 'main' }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (res.ok) return true;
    console.error(`Deploy trigger failed: GitHub answered ${res.status} for ${env.GITHUB_REPO}.`);
    return false;
  } catch (e) {
    console.error(`Deploy trigger failed: ${e?.message || e}`);
    return false;
  }
}

/**
 * Handler helper: 'skipped' when not configured; otherwise waits for GitHub (about 300 ms) and reports
 * 'queued' or 'failed', so the editor can warn when the site was not rebuilt (an expired token, say).
 * The same promise is also handed to waitUntil, so a client that disconnects mid-call cannot cancel the
 * trigger. Never throws.
 */
export async function queueDeploy(context, opts) {
  try {
    if (!deployConfigured(context.env)) return 'skipped';
    const run = triggerDeploy(context.env, opts);
    if (typeof context.waitUntil === 'function') context.waitUntil(run);
    return (await run) ? 'queued' : 'failed';
  } catch (e) {
    console.error(`Deploy trigger failed: ${e?.message || e}`);
    return 'failed';
  }
}
