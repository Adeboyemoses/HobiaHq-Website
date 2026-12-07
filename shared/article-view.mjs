// The <article class="art"> markup for one article. Pure (no fs/path): used by build.mjs and by the admin preview.
import { esc, iso, fmtDate } from './format.mjs';
import { renderBody, bodyStats } from './render.mjs';

const SITE_URL = 'https://hobiahq.com';
const eyebrow = t => `<p class="eyebrow">${t}</p>`;

const share = (slug, title) => {
  const u = encodeURIComponent(`${SITE_URL}/insights/${slug}/`), t = encodeURIComponent(title);
  return `<a href="https://www.linkedin.com/sharing/share-offsite/?url=${u}" rel="noopener">LinkedIn</a><a href="https://x.com/intent/post?url=${u}&amp;text=${t}" rel="noopener">X</a><a href="mailto:?subject=${t}&amp;body=${u}">Email</a>`;
};

const cover = c => c && c.key
  ? `\n<figure class="art__cover"><img src="/media/${esc(c.key)}" alt="${esc(c.alt || '')}" width="${Number(c.width) || ''}" height="${Number(c.height) || ''}" fetchpriority="high" style="width:100%;height:auto"></figure>`
  : '';

/** doc: ArticleDoc. opts: { slug, updated? 'YYYY-MM-DD' (defaults to doc.date), draft? boolean }. */
export function articleMarkup(doc, { slug, updated, draft = false }) {
  const p = {
    ...doc, author: doc.author || 'Hobia', tags: doc.tags || [], takeaways: doc.takeaways || [],
    updated: updated || doc.date, html: renderBody(doc.body), minutes: bodyStats(String(doc.body ?? '')).minutes, slug, draft
  };
  return `<article class="art">
<header class="phead phead--art"><div class="wrap wrap--read"><nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><a href="/insights/">Insights</a></nav>
${p.draft ? '<p class="draft">Draft. Not published.</p>' : ''}${p.tags[0] ? eyebrow(esc(p.tags[0])) : ''}<h1>${esc(p.title)}</h1><p class="lead">${esc(p.description)}</p>
<p class="meta"><span>${esc(p.author)}</span><time datetime="${iso(p.date)}">${fmtDate(p.date)}</time>${iso(p.updated) !== iso(p.date) ? `<span>Updated <time datetime="${iso(p.updated)}">${fmtDate(p.updated)}</time></span>` : ''}<span>${p.minutes} min read</span></p>${cover(p.cover)}</div></header>
<div class="wrap wrap--read prose">
${p.takeaways.length ? `<aside class="short" aria-label="Summary"><h2>In short</h2><ul>${p.takeaways.map(t => `<li>${esc(t)}</li>`).join('')}</ul></aside>` : ''}
${p.html}
<footer class="art__foot">${p.tags.length ? `<p class="tags">${p.tags.map(t => `<span>${esc(t)}</span>`).join('')}</p>` : ''}<p class="share"><span>Share</span>${share(slug, p.title)}<a href="/insights/${esc(slug)}.md">Read as Markdown</a></p></footer>
</div></article>`;
}
