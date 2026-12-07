// Article storage on D1: working copy, live snapshot, version history.
import { slugify } from './render.mjs';
import { validateSlug, validateDoc, checklist } from './article-rules.js';

export { validateSlug, validateDoc, checklist };

export class ConflictError extends Error { constructor() { super('Someone else changed this article.'); this.name = 'ConflictError'; this.status = 409; } }
export class SlugError extends Error { constructor(message) { super(message); this.name = 'SlugError'; this.status = 400; } }
export class DocError extends Error { constructor(messages) { super(messages[0]); this.name = 'DocError'; this.status = 400; this.messages = messages; } }

const MAX_VERSIONS = 30;

// ISO-8601 with milliseconds. Strictly increasing per article so it can serve as the concurrency token.
function nextStamp(prev) {
  let t = Date.now();
  if (prev) { const p = Date.parse(prev); if (!(t > p)) t = p + 1; }
  return new Date(t).toISOString();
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

async function uniqueSlug(env, base) {
  let slug = base, n = 2;
  while (await env.DB.prepare('SELECT 1 AS x FROM articles WHERE slug = ?').bind(slug).first()) slug = `${base}-${n++}`;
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
  if (slug !== row.slug && await env.DB.prepare('SELECT 1 AS x FROM articles WHERE slug = ? AND id != ?').bind(slug, String(id)).first())
    throw new SlugError('Another article already uses that address.');

  const stamp = nextStamp(row.updated_at);
  const json = JSON.stringify(doc);
  let res;
  try {
    // Guarded on the token so a concurrent save can never be overwritten.
    res = await env.DB.prepare('UPDATE articles SET slug = ?, working = ?, updated_at = ?, updated_by = ? WHERE id = ? AND updated_at = ?')
      .bind(slug, json, stamp, editor.email, String(id), expectedUpdatedAt).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e?.message))) throw new SlugError('Another article already uses that address.');
    throw e;
  }
  if (!res.meta?.changes) throw new ConflictError();
  if (makeVersion) await addVersion(env, id, json, 'manual', editor.email);
  return getArticle(env, id);
}

export async function addVersion(env, articleId, docJson, kind, by) {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO article_versions (article_id, doc, kind, created_at, created_by) VALUES (?, ?, ?, ?, ?)').bind(String(articleId), docJson, kind, Date.now(), by),
    env.DB.prepare('DELETE FROM article_versions WHERE article_id = ?1 AND id NOT IN (SELECT id FROM article_versions WHERE article_id = ?1 ORDER BY id DESC LIMIT ?2)').bind(String(articleId), MAX_VERSIONS)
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
  const res = await env.DB.prepare('DELETE FROM articles WHERE id = ? AND live IS NULL').bind(String(id)).run();
  if (!res.meta?.changes) return false;
  await env.DB.prepare('DELETE FROM article_versions WHERE article_id = ?').bind(String(id)).run();
  return true;
}
