// Article storage on D1: working copy, live snapshot, version history.
import { slugify } from './render.mjs';
import { validateSlug, validateDoc, checklist } from './article-rules.js';

export { validateSlug, validateDoc, checklist };

export class ConflictError extends Error { constructor() { super('Someone else changed this article.'); this.name = 'ConflictError'; this.status = 409; } }
export class SlugError extends Error { constructor(message) { super(message); this.name = 'SlugError'; this.status = 400; } }
export class DocError extends Error { constructor(messages) { super(messages[0]); this.name = 'DocError'; this.status = 400; this.messages = messages; } }

const MAX_VERSIONS = 30;

// Epoch milliseconds, strictly increasing per article so it can serve as the concurrency token.
export function nextStamp(prev) {
  const t = Date.now();
  return prev != null && !(t > prev) ? prev + 1 : t;
}

const toArticle = (r) => r && ({
  id: r.id, slug: r.slug, status: r.status, working: JSON.parse(r.working), live: r.live ? JSON.parse(r.live) : null,
  publish_at: r.publish_at ?? null, published_at: r.published_at ?? null, created_at: r.created_at, updated_at: r.updated_at, updated_by: r.updated_by
});

export async function getArticle(env, id) {
  return toArticle(await env.DB.prepare('SELECT * FROM articles WHERE id = ?').bind(String(id)).first());
}

export async function listArticles(env) {
  const { results } = await env.DB.prepare('SELECT id, slug, status, working, live, publish_at, published_at, updated_at, updated_by FROM articles ORDER BY updated_at DESC').all();
  return results.map((r) => {
    const w = JSON.parse(r.working);
    return { id: r.id, slug: r.slug, status: r.status, title: w.title, date: w.date, author: w.author, tags: w.tags,
      is_live: Boolean(r.live), publish_at: r.publish_at ?? null, published_at: r.published_at ?? null, updated_at: r.updated_at, updated_by: r.updated_by };
  });
}

// A slug is taken while any article uses it as its working slug or holds it as its live (published or scheduled) slug.
const SLUG_TAKEN = "SELECT 1 AS x FROM articles WHERE (slug = ?1 OR json_extract(live, '$.slug') = ?1) AND id != ?2";
const slugTaken = (env, slug, exceptId = '') => env.DB.prepare(SLUG_TAKEN).bind(slug, String(exceptId)).first();

async function uniqueSlug(env, base) {
  let slug = base, n = 2;
  while (await slugTaken(env, slug)) {
    const suffix = `-${n++}`;
    slug = base.slice(0, 80 - suffix.length).replace(/-+$/, '') + suffix;
  }
  return slug;
}

export async function createArticle(env, editor, { title }) {
  const t = String(title ?? '').trim().slice(0, 200);
  if (!t) throw new DocError(['Enter a title.']);
  const base = slugify(t).slice(0, 80).replace(/-$/, '') || 'untitled';
  const doc = { title: t, description: '', date: new Date().toISOString().slice(0, 10), author: editor.name, tags: [], takeaways: [], body: '', cover: null, canonical: null, noindex: false };
  const id = crypto.randomUUID(), stamp = nextStamp(null);
  for (let attempt = 0; ; attempt++) {
    const slug = await uniqueSlug(env, base);
    try {
      await env.DB.prepare('INSERT INTO articles (id, slug, status, working, live, publish_at, published_at, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)')
        .bind(id, slug, 'draft', JSON.stringify(doc), stamp, stamp, editor.email).run();
      return getArticle(env, id);
    } catch (e) { if (attempt > 3 || !/UNIQUE/i.test(String(e?.message))) throw e; }
  }
}

export async function saveArticle(env, id, { doc, slug, expectedUpdatedAt, editor, makeVersion }) {
  const row = await env.DB.prepare('SELECT slug, updated_at FROM articles WHERE id = ?').bind(String(id)).first();
  if (!row) return null;
  if (expectedUpdatedAt !== row.updated_at) throw new ConflictError();
  const slugErr = validateSlug(slug);
  if (slugErr) throw new SlugError(slugErr);
  const problems = validateDoc(doc);
  if (problems.length) throw new DocError(problems);
  if (await slugTaken(env, slug, id)) throw new SlugError('Another article already uses that address.');

  const stamp = nextStamp(row.updated_at);
  const json = JSON.stringify(pickDoc(doc));
  const by = editor.email;
  // One batch (one transaction): the version and prune first, then the guarded update last. The version is guarded on
  // the token this request read (the update bumps it, so an old token never matches twice, even within a millisecond)
  // and on the same slug condition as the update, so a lost race writes nothing.
  // The NOT EXISTS closes the race where another article publishes under this slug between the check and the write.
  const free = "NOT EXISTS (SELECT 1 FROM articles WHERE json_extract(live, '$.slug') = ?1 AND id != ?5)";
  const stmts = [];
  if (makeVersion) stmts.push(
    env.DB.prepare(`INSERT INTO article_versions (article_id, doc, kind, created_at, created_by) SELECT ?5, ?2, 'manual', ?3, ?4
      WHERE EXISTS (SELECT 1 FROM articles WHERE id = ?5 AND updated_at = ?6) AND ${free}`)
      .bind(slug, json, Date.now(), by, String(id), expectedUpdatedAt),
    pruneStatement(env, id)
  );
  stmts.push(
    env.DB.prepare(`UPDATE articles SET slug = ?1, working = ?2, updated_at = ?3, updated_by = ?4 WHERE id = ?5 AND updated_at = ?6 AND ${free}`)
      .bind(slug, json, stamp, by, String(id), expectedUpdatedAt));
  let out;
  try { out = await env.DB.batch(stmts); } catch (e) {
    if (/UNIQUE/i.test(String(e?.message))) throw new SlugError('Another article already uses that address.');
    throw e;
  }
  if (!out.at(-1).meta?.changes) {
    if (await slugTaken(env, slug, id)) throw new SlugError('Another article already uses that address.');
    throw new ConflictError();
  }
  return getArticle(env, id);
}

export const pruneStatement = (env, articleId) =>
  env.DB.prepare('DELETE FROM article_versions WHERE article_id = ?1 AND id NOT IN (SELECT id FROM article_versions WHERE article_id = ?1 ORDER BY id DESC LIMIT ?2)').bind(String(articleId), MAX_VERSIONS);

// Only the known ArticleDoc fields are stored; anything else a client sends is dropped.
const pickDoc = (d) => ({
  title: d.title, description: d.description, date: d.date, author: d.author, tags: d.tags, takeaways: d.takeaways, body: d.body,
  cover: d.cover === null ? null : { key: d.cover.key, alt: d.cover.alt, width: d.cover.width, height: d.cover.height },
  canonical: d.canonical, noindex: d.noindex
});

export async function addVersion(env, articleId, docJson, kind, by) {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO article_versions (article_id, doc, kind, created_at, created_by) VALUES (?, ?, ?, ?, ?)').bind(String(articleId), docJson, kind, Date.now(), by),
    pruneStatement(env, articleId)
  ]);
}

export async function listVersions(env, articleId) {
  const { results } = await env.DB.prepare('SELECT id, kind, created_at, created_by FROM article_versions WHERE article_id = ? ORDER BY id DESC').bind(String(articleId)).all();
  return results;
}

export async function getVersion(env, articleId, versionId) {
  const r = await env.DB.prepare('SELECT doc FROM article_versions WHERE article_id = ? AND id = ?').bind(String(articleId), Number(versionId)).first();
  return r ? JSON.parse(r.doc) : null;
}

/** Deletes a draft. A live article must be unpublished first. Returns false when refused or missing. */
export async function deleteArticle(env, id) {
  const out = await env.DB.batch([
    env.DB.prepare('DELETE FROM article_versions WHERE article_id = ?1 AND EXISTS (SELECT 1 FROM articles WHERE id = ?1 AND live IS NULL)').bind(String(id)),
    env.DB.prepare('DELETE FROM articles WHERE id = ? AND live IS NULL').bind(String(id))
  ]);
  return Boolean(out[1].meta?.changes);
}
