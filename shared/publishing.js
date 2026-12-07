// Publishing on D1: publish, schedule, unpublish, restore, the build export and the deploy bookkeeping.
// Every time is epoch milliseconds. Status changes are guarded on updated_at, so a stale request writes nothing.
import { getArticle, checklist, nextStamp, pruneStatement, ConflictError } from './articles.js';

export class BlockedError extends Error {
  constructor(blocking) { super(blocking[0]); this.name = 'BlockedError'; this.status = 422; this.blocking = blocking; }
}
export class AtError extends Error {
  constructor() { super('Enter a valid publish time.'); this.name = 'AtError'; this.status = 400; }
}
export class ScheduleLiveError extends Error {
  constructor() { super('This article is live. Publish now, or unpublish it before scheduling.'); this.name = 'ScheduleLiveError'; this.status = 409; }
}

export const articlePath = (slug) => `/insights/${slug}/`;

// Statements that depend on the article update are guarded on the token the request read (?2) and run before it.
// Every writer bumps the token, so an old token can never match again: a lost race writes nothing.
// (Guarding on the new stamp would not be safe: two writers in the same millisecond compute the same stamp.)

/**
 * Copies the working copy to the live copy and records a 'publish' version.
 * `at` (ISO-8601) in the future schedules the article; absent, now or past publishes now.
 * Returns the article, or null when it does not exist.
 */
export async function publishArticle(env, id, editor, { at, expectedUpdatedAt } = {}, now = Date.now()) {
  const row = await env.DB.prepare('SELECT slug, status, working, live, publish_at, updated_at FROM articles WHERE id = ?').bind(String(id)).first();
  if (!row) return null;
  if (expectedUpdatedAt !== row.updated_at) throw new ConflictError();

  let when = now;
  if (at !== undefined && at !== null && at !== '') {
    when = typeof at === 'string' ? Date.parse(at) : NaN;
    if (!Number.isFinite(when)) throw new AtError();
  }
  const scheduled = when > now;
  // Scheduling would replace the public copy and drop the article from the site until its time; refuse instead.
  const wasPublic = row.status === 'live' || (row.status === 'scheduled' && row.publish_at <= now);
  if (scheduled && wasPublic) throw new ScheduleLiveError();

  const working = JSON.parse(row.working);
  const { blocking } = checklist(working);
  if (blocking.length) throw new BlockedError(blocking);

  const goesPublic = scheduled ? when : now;
  const live = { ...working, slug: row.slug, updated: new Date(goesPublic).toISOString().slice(0, 10) };
  const oldSlug = row.live ? JSON.parse(row.live).slug : null;
  // Only an address that was public gets a redirect; a never-public (scheduled, not due) one is not revealed.
  const moved = wasPublic && Boolean(oldSlug) && oldSlug !== row.slug;
  const oldPath = moved ? articlePath(oldSlug) : null, newPath = articlePath(row.slug);
  const stamp = nextStamp(row.updated_at);
  const by = editor.email;
  const sid = String(id);
  // Scheduling must not move an article that became due (and may have been exported) after it was read.
  // Checked at write time with the real clock; the value is an integer we computed, so it is inlined.
  const notDue = scheduled ? ` AND NOT (status = 'scheduled' AND publish_at <= ${Math.trunc(Math.max(now, Date.now()))})` : '';
  const GUARD = `EXISTS (SELECT 1 FROM articles WHERE id = ?1 AND updated_at = ?2${notDue})`;

  const stmts = [
    env.DB.prepare(`INSERT INTO article_versions (article_id, doc, kind, created_at, created_by) SELECT ?1, ?3, 'publish', ?4, ?5 WHERE ${GUARD}`)
      .bind(sid, row.updated_at, row.working, Date.now(), by),
    pruneStatement(env, id)
  ];
  // Redirects: old -> new; anything that pointed at old now points at new (no chains); nothing redirects away
  // from the new address once it is public (no loops, and a reused address is never shadowed by a stale redirect).
  // Scheduling keeps a redirect from the new address: it still serves until the article is due, and buildExport
  // drops any redirect whose from-path is an exported article's address.
  if (moved) stmts.push(
    env.DB.prepare(`UPDATE redirects SET to_path = ?3 WHERE to_path = ?4 AND ${GUARD}`).bind(sid, row.updated_at, newPath, oldPath));
  if (!scheduled) stmts.push(env.DB.prepare(`DELETE FROM redirects WHERE from_path = ?3 AND ${GUARD}`).bind(sid, row.updated_at, newPath));
  if (moved) stmts.push(
    env.DB.prepare(`INSERT INTO redirects (from_path, to_path) SELECT ?3, ?4 WHERE ${GUARD} ON CONFLICT(from_path) DO UPDATE SET to_path = excluded.to_path`)
      .bind(sid, row.updated_at, oldPath, newPath));
  // The article update runs last: until then the old token still marks this request as current.
  stmts.push(
    // published_at is the first public publish: set once, never overwritten.
    env.DB.prepare(`UPDATE articles SET status = ?, live = ?, publish_at = ?, published_at = COALESCE(published_at, ?), updated_at = ?, updated_by = ?
      WHERE id = ? AND updated_at = ?${notDue}`)
      .bind(scheduled ? 'scheduled' : 'live', JSON.stringify(live), scheduled ? when : null, scheduled ? null : now, stamp, by, sid, row.updated_at));

  const out = await env.DB.batch(stmts);
  if (!out.at(-1).meta?.changes) throw new ConflictError();
  return getArticle(env, id);
}

/** Takes the article off the site: status draft, no live copy, no redirects to it. Null when missing. */
export async function unpublishArticle(env, id, editor) {
  const sid = String(id);
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await env.DB.prepare('SELECT status, live, updated_at FROM articles WHERE id = ?').bind(sid).first();
    if (!row) return null;
    if (row.status === 'draft' && row.live === null) return getArticle(env, id); // nothing to take down
    const stamp = nextStamp(row.updated_at);
    // The redirect delete reads the live slug from the same unchanged row the update is guarded on.
    const out = await env.DB.batch([
      env.DB.prepare(`DELETE FROM redirects WHERE to_path = (SELECT '/insights/' || json_extract(live, '$.slug') || '/' FROM articles WHERE id = ?1 AND updated_at = ?2)`)
        .bind(sid, row.updated_at),
      env.DB.prepare(`UPDATE articles SET status = 'draft', live = NULL, publish_at = NULL, updated_at = ?, updated_by = ? WHERE id = ? AND updated_at = ?`)
        .bind(stamp, editor.email, sid, row.updated_at)
    ]);
    if (out[1].meta?.changes) return getArticle(env, id);
  }
  throw new ConflictError();
}

/**
 * Loads a saved version into the working copy only. Null when the article or version is missing.
 * keepCurrent: first keep the current working copy as a 'manual' version (skipped when the newest version already is
 * it). The target doc is read before anything is written and applied from that read, so pruning the oldest version in
 * the same batch can never lose it. All in one guarded batch: a stale token writes nothing.
 */
export async function restoreVersion(env, id, versionId, editor, expectedUpdatedAt, { keepCurrent = false } = {}) {
  const sid = String(id);
  const row = await env.DB.prepare('SELECT updated_at, working FROM articles WHERE id = ?').bind(sid).first();
  if (!row) return null;
  const vid = Number(versionId);
  if (!Number.isInteger(vid)) return null;
  const v = await env.DB.prepare('SELECT doc FROM article_versions WHERE article_id = ? AND id = ?').bind(sid, vid).first();
  if (!v) return null;
  if (expectedUpdatedAt !== row.updated_at) throw new ConflictError();
  const stmts = [];
  if (keepCurrent) {
    const newest = await env.DB.prepare('SELECT doc FROM article_versions WHERE article_id = ? ORDER BY id DESC LIMIT 1').bind(sid).first();
    if (!newest || newest.doc !== row.working) stmts.push(
      env.DB.prepare('INSERT INTO article_versions (article_id, doc, kind, created_at, created_by) SELECT ?1, ?3, \'manual\', ?4, ?5 WHERE EXISTS (SELECT 1 FROM articles WHERE id = ?1 AND updated_at = ?2)')
        .bind(sid, expectedUpdatedAt, row.working, Date.now(), editor.email),
      pruneStatement(env, id));
  }
  stmts.push(env.DB.prepare('UPDATE articles SET working = ?, updated_at = ?, updated_by = ? WHERE id = ? AND updated_at = ?')
    .bind(v.doc, nextStamp(row.updated_at), editor.email, sid, expectedUpdatedAt));
  const out = await env.DB.batch(stmts);
  if (!out.at(-1).meta?.changes) throw new ConflictError();
  return getArticle(env, id);
}

/**
 * What the build publishes: live copies of live articles and of scheduled ones that are due, newest first,
 * plus every redirect. generated_at (epoch ms) goes back to POST /deployed as asOf.
 */
export async function buildExport(env, now = new Date()) {
  const ms = now instanceof Date ? now.getTime() : Number(now);
  const { results } = await env.DB.prepare(
    "SELECT live FROM articles WHERE live IS NOT NULL AND (status = 'live' OR (status = 'scheduled' AND publish_at <= ?))"
  ).bind(ms).all();
  const articles = results.map((r) => JSON.parse(r.live))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  // Only redirects to an exported article: never reveal an upcoming address or redirect to a 404.
  // Never one from an exported article's address: a stale redirect must not shadow a live article.
  const paths = new Set(articles.map((a) => articlePath(a.slug)));
  const { results: rs } = await env.DB.prepare('SELECT from_path, to_path FROM redirects ORDER BY from_path').all();
  return {
    generated_at: ms, articles,
    redirects: rs.filter((r) => paths.has(r.to_path) && !paths.has(r.from_path)).map((r) => ({ from: r.from_path, to: r.to_path }))
  };
}

/**
 * After a deploy: marks scheduled articles live when due by both now and asOf (the export's generated_at, required),
 * so nothing that became due after the build started is marked live. Also clears expired sign-in rows.
 */
export async function markDeployed(env, now, asOf) {
  if (!Number.isFinite(now) || !Number.isFinite(asOf)) throw new TypeError('markDeployed needs now and asOf (epoch ms).');
  const cutoff = Math.min(now, asOf);
  const out = await env.DB.batch([
    env.DB.prepare("UPDATE articles SET status = 'live', published_at = COALESCE(published_at, publish_at), publish_at = NULL WHERE status = 'scheduled' AND publish_at <= ?").bind(cutoff),
    env.DB.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM login_codes WHERE expires_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now)
  ]);
  return out[0].meta?.changes ?? 0;
}

/** Scheduled articles whose time has passed and are not yet marked live. */
export async function dueCount(env, now = Date.now()) {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM articles WHERE status = 'scheduled' AND publish_at <= ?").bind(now).first('n')) ?? 0;
}
