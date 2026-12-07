// Builds the site into dist/.  Usage: node build.mjs [--local <export.json>] [--out <dir>]
// Without --local it fetches the published-article export from EXPORT_URL (Bearer BUILD_TOKEN), retrying 3 times.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { SITE, shell, esc, abs, iso, fmtDate, rule, eyebrow, pageHead, cta, postCard, crumbsLd } from './src/site.mjs';
import { pages } from './src/pages.mjs';
import { renderBody, slugify, bodyStats } from './shared/render.mjs';
import { articleMarkup } from './shared/article-view.mjs';
import { publicArticleProblems } from './shared/article-rules.js';

const argv = process.argv.slice(2);
const flag = name => { const i = argv.indexOf(name); if (i === -1) return null; if (!argv[i + 1] || argv[i + 1].startsWith('--')) fail(`${name} needs a value`); return argv[i + 1]; };
const fail = msg => { console.error(`build: ${msg}`); process.exit(1); };
const OUT = flag('--out') || 'dist';
const write = (p, s) => { const f = path.join(OUT, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const hash = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 10);

// ── the export: published articles and redirects ─────────────────────────
async function loadExport() {
  const local = flag('--local');
  if (local) return JSON.parse(fs.readFileSync(local, 'utf8'));
  const url = process.env.EXPORT_URL || 'https://hobiahq.com/api/admin/export';
  let delay = Number(process.env.BUILD_RETRY_DELAY_MS), last;
  if (!Number.isFinite(delay) || delay < 0 || process.env.BUILD_RETRY_DELAY_MS === '' || process.env.BUILD_RETRY_DELAY_MS == null) delay = 1000;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { Authorization: `Bearer ${process.env.BUILD_TOKEN || ''}` }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      last = e; console.error(`build: export fetch attempt ${attempt} of 3 failed: ${e.cause?.code || e.message}`);
      if (attempt < 3) { await new Promise(res => setTimeout(res, delay)); delay *= 2; }
    }
  }
  return fail(`could not fetch the export from ${url} (${last?.message})`);
}
const COVER_KEY_RE = /^[a-f0-9]{64}\.(webp|jpe?g|png)$/;
const isDim = v => Number.isInteger(v) && v > 0 && v <= 10000;
const realDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
function validateExport(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) fail('the export must be a JSON object');
  if (typeof x.generated_at !== 'number' || !Number.isFinite(x.generated_at) || x.generated_at <= 0) fail('the export "generated_at" must be a positive number (epoch ms)');
  if (!Array.isArray(x.articles)) fail('the export has no "articles" array');
  if (!Array.isArray(x.redirects)) fail('the export has no "redirects" array');
  const paths = new Set();
  x.articles.forEach((a, i) => {
    const name = `article #${i + 1}${a?.slug ? ` (${a.slug})` : ''}`;
    if (!a || !a.slug) fail(`${name} is missing "slug"`);
    // The same rule publishArticle applies (shared/article-rules.js), so a published article can never fail here.
    for (const p of publicArticleProblems(a)) fail(`${name} is missing "${p.field}"${p.field === 'date' ? ' or it is not a real YYYY-MM-DD date' : ''}`);
    if (typeof a.slug !== 'string' || !slugify(a.slug) || slugify(a.slug) !== a.slug) fail(`${name} has an invalid slug`);
    if (!realDate(a.date)) fail(`${name} "date" must be a real YYYY-MM-DD date`);
    if (a.updated != null && !realDate(a.updated)) fail(`${name} "updated" must be a real YYYY-MM-DD date`);
    paths.add(`/insights/${a.slug}/`);
    if (a.canonical != null) { let ok = false; try { ok = typeof a.canonical === 'string' && new URL(a.canonical).protocol === 'https:'; } catch {} if (!ok) fail(`${name} "canonical" must be an https URL`); }
    const c = a.cover;
    if (c != null) {
      if (typeof c !== 'object' || Array.isArray(c)) fail(`${name} "cover" must be an object or null`);
      if (typeof c.key !== 'string' || !COVER_KEY_RE.test(c.key)) fail(`${name} has an invalid cover key`);
      if (!isDim(c.width) || !isDim(c.height)) fail(`${name} cover width and height must be positive whole numbers up to 10000`);
      if (typeof c.alt !== 'string') fail(`${name} cover alt must be text`);
    }
  });
  const froms = new Set();
  x.redirects.forEach((r, i) => {
    for (const k of ['from', 'to']) if (typeof r?.[k] !== 'string' || !r[k].startsWith('/insights/') || /\s/.test(r[k])) fail(`redirect #${i + 1} "${k}" must be a path starting with /insights/ (got ${JSON.stringify(r?.[k])})`);
    if (froms.has(r.from)) fail(`redirect #${i + 1}: duplicate "from" ${r.from}`);
    froms.add(r.from);
    if (paths.has(r.from)) fail(`redirect #${i + 1}: "from" ${r.from} is an article address`);
  });
}
const META_DIR = process.env.BUILD_META_DIR || '.build';
fs.rmSync(path.join(META_DIR, 'export-generated-at'), { force: true });   // never leave a stale value behind
const exported = await loadExport();
validateExport(exported);

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync('public', OUT, { recursive: true });
// The admin app (scripts/build-admin.mjs) replaces whatever public/admin holds. Skipped when it has not been built.
const ADMIN_DIST = process.env.ADMIN_DIST_DIR || 'admin-dist';
if (fs.existsSync(path.join(ADMIN_DIST, 'index.html'))) fs.cpSync(ADMIN_DIST, path.join(OUT, 'admin'), { recursive: true });
else console.warn(`build: ${ADMIN_DIST}/ not found, the admin app is not included (run node scripts/build-admin.mjs)`);
// For the deploy workflow, which posts it back as asOf. Kept outside dist.
fs.mkdirSync(META_DIR, { recursive: true }); fs.writeFileSync(path.join(META_DIR, 'export-generated-at'), String(exported.generated_at));

// ── assets, with a content hash in the file name so they can be cached for a year ──
const css = fs.readFileSync('src/styles.css', 'utf8'), js = fs.readFileSync('src/app.js', 'utf8');
const assets = { css: `styles.${hash(css)}.css`, js: `app.${hash(js)}.js` };
write(`assets/${assets.css}`, css); write(`assets/${assets.js}`, js);
write('admin/site.css', css);   // the editor preview uses the live stylesheet

// ── articles ─────────────────────────────────────────────────────────────
const all = exported.articles.map(a => {
  const slug = slugify(a.slug);
  const { words, minutes } = bodyStats(a.body || '');
  return { ...a, slug, path: `/insights/${slug}/`, md: String(a.body || '').trim(), html: renderBody(a.body || ''), words, minutes,
    author: a.author || 'Hobia', tags: a.tags || [], takeaways: a.takeaways || [], updated: a.updated || a.date, cover: a.cover?.key ? a.cover : null, noindex: Boolean(a.noindex) };
}).sort((a, b) => new Date(b.date) - new Date(a.date));
const slugs = new Set(); for (const p of all) { if (slugs.has(p.slug)) throw new Error(`two articles share the address ${p.path}`); slugs.add(p.slug); }
const built = all;                                  // every exported article gets a page
const posts = all.filter(p => !p.noindex);          // what the feed, sitemap, list and llms files carry

const postMd = p => `# ${p.title}\n\n> ${p.description}\n\nBy ${p.author} · ${fmtDate(p.date)} · ${abs(p.path)}\n\n${p.takeaways.length ? `## In short\n\n${p.takeaways.map(t => `- ${t}`).join('\n')}\n\n` : ''}${p.md}\n`;

const articlePage = (p) => {
  const i = posts.indexOf(p), newer = i > 0 ? posts[i - 1] : undefined, older = i >= 0 ? posts[i + 1] : undefined;
  const personal = p.author !== 'Hobia' && p.author !== 'Hobia team';
  return { path: p.path, title: p.title, description: p.description, type: 'article', image: p.cover ? `/media/${p.cover.key}` : `/assets/og/${p.slug}.png`, imageWidth: p.cover ? p.cover.width : undefined, imageHeight: p.cover ? p.cover.height : undefined, canonical: p.canonical || undefined, noindex: p.noindex, ldType: 'WebPage',
    head: `<meta property="article:published_time" content="${iso(p.date)}">\n<meta property="article:modified_time" content="${iso(p.updated)}">\n<meta name="author" content="${esc(p.author)}">\n${p.tags.map(t => `<meta property="article:tag" content="${esc(t)}">`).join('\n')}\n<link rel="alternate" type="text/markdown" href="/insights/${p.slug}.md">`,
    graph: [crumbsLd([['Home', '/'], ['Insights', '/insights/'], [p.title, p.path]]), {
      '@type': 'BlogPosting', '@id': abs(p.path) + '#article', mainEntityOfPage: { '@id': abs(p.path) + '#webpage' }, headline: p.title, description: p.description,
      datePublished: iso(p.date), dateModified: iso(p.updated), inLanguage: 'en', wordCount: p.words, keywords: p.tags.join(', '), isAccessibleForFree: true,
      image: abs(p.cover ? `/media/${p.cover.key}` : `/assets/og/${p.slug}.png`), url: abs(p.path),
      author: personal ? { '@type': 'Person', name: p.author, worksFor: { '@id': abs('/#organization') } } : { '@id': abs('/#organization') },
      publisher: { '@id': abs('/#organization') } }],
    body: `${articleMarkup({ ...p, body: p.md }, { slug: p.slug, updated: p.updated })}
${newer || older ? `<section class="sec sec--white"><div class="wrap">${rule}${eyebrow('Keep reading')}<div class="g3 posts">${[newer, older].filter(Boolean).map(postCard).join('')}</div></div></section>` : ''}
${cta('Want to talk about this?', 'Investors, partners and press can reach us directly.')}` };
};

const listPage = { path: '/insights/', title: 'Insights', description: 'Notes from Hobia on building software for African commerce: what we are learning from shops, restaurants and the people who run them.', ldType: 'CollectionPage',
  graph: [crumbsLd([['Home', '/'], ['Insights', '/insights/']]), { '@type': 'Blog', '@id': abs('/insights/#blog'), name: 'Hobia Insights', url: abs('/insights/'), publisher: { '@id': abs('/#organization') }, blogPost: posts.map(p => ({ '@type': 'BlogPosting', headline: p.title, url: abs(p.path), datePublished: iso(p.date) })) }],
  body: `${pageHead('Insights', 'What we are learning.', 'Notes on building software for African commerce, from the counter up.')}
<section class="sec"><div class="wrap">${posts.length ? `<div class="g3 posts">${posts.map(postCard).join('')}</div>` : `<div class="card note"><h2>The first article is on its way.</h2><p>We publish when we have something worth your time. The <a href="/insights/feed.xml">feed</a> will carry it when it lands.</p></div>`}</div></section>` };

const allPages = [...pages(posts), listPage, ...built.map(articlePage)];
for (const pg of allPages) write(pg.path.endsWith('/') ? pg.path + 'index.html' : pg.path, shell(pg, assets));
for (const p of built) write(`insights/${p.slug}.md`, postMd(p));

// ── feed, sitemap, robots ────────────────────────────────────────────────
const cdata = s => `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
write('insights/feed.xml', `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>${SITE.name} Insights</title><subtitle>${SITE.descriptor}</subtitle>
<link href="${abs('/insights/feed.xml')}" rel="self"/><link href="${abs('/insights/')}"/><id>${abs('/insights/')}</id>
<updated>${iso(posts[0]?.updated || '2026-12-07')}</updated><author><name>${SITE.name}</name></author>
${posts.map(p => `<entry><title>${esc(p.title)}</title><link href="${abs(p.path)}"/><id>${abs(p.path)}</id><published>${iso(p.date)}</published><updated>${iso(p.updated)}</updated><author><name>${esc(p.author)}</name></author><summary>${esc(p.description)}</summary><content type="html">${cdata(p.html)}</content></entry>`).join('\n')}
</feed>\n`);

write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...pages(posts), listPage].filter(p => !p.noindex && !p.noSitemap).map(p => `<url><loc>${abs(p.path)}</loc></url>`).join('\n')}\n${posts.map(p => `<url><loc>${abs(p.path)}</loc><lastmod>${iso(p.updated).slice(0, 10)}</lastmod></url>`).join('\n')}\n</urlset>\n`);

// Crawlers are named one by one so the intent is on record, not left to each company's default.
const SEARCH_BOTS = ['Googlebot', 'bingbot', 'DuckDuckBot', 'Applebot', 'OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'DuckAssistBot', 'MistralAI-Index', 'MistralAI-User', 'meta-webindexer', 'meta-externalfetcher', 'Amzn-SearchBot', 'Amzn-User'];
const TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'meta-externalagent', 'Amazonbot', 'MistralAI-Training', 'Bytespider'];
const block = (bots, rule2) => bots.map(b => `User-agent: ${b}`).join('\n') + `\n${rule2}\nDisallow: /admin/\nDisallow: /api/\n`;
write('robots.txt', `# ${SITE.url}/robots.txt
# Hobia welcomes search engines and AI assistants. Policy: search and live answers allowed; training ${SITE.allowAiTraining ? 'allowed' : 'not allowed'}.

# Search engines, AI search indexes, and assistants fetching a page for a user
${block(SEARCH_BOTS, 'Allow: /')}
# Crawlers that collect text to train AI models
${block(TRAINING_BOTS, SITE.allowAiTraining ? 'Allow: /' : 'Disallow: /')}
# Everyone else
User-agent: *
Allow: /
Disallow: /admin/
Disallow: /api/

Sitemap: ${abs('/sitemap.xml')}
`);

// ── llms.txt: a plain-text map of the site for AI assistants ─────────────
const text = h => h.replace(/<(script|style|svg|form|nav)[\s\S]*?<\/\1>/g, '').replace(/<h1[^>]*>([\s\S]*?)<\/h1>/g, '\n# $1\n').replace(/<h2[^>]*>([\s\S]*?)<\/h2>/g, '\n## $1\n').replace(/<h3[^>]*>([\s\S]*?)<\/h3>/g, '\n### $1\n')
  .replace(/<li[^>]*>/g, '\n- ').replace(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g, '\n- $1: $2').replace(/<br\s*\/?>/g, ', ').replace(/<\/(p|div|section|ul|dl|article|header)>/g, '\n').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const core = pages(posts).filter(p => !p.noindex);
write('llms.txt', `# ${SITE.name}

> ${SITE.description}

${SITE.legalName} (${SITE.rc}) is a technology company in ${SITE.region}, ${SITE.countryName}. Hobia is the parent company. Its products have their own names and websites. Phaneum (${SITE.phaneumUrl}) is the product for shops and restaurants. Hobia is not a payments company. Contact: ${SITE.email}.

## Pages

${core.map(p => `- [${p.title}](${abs(p.path)}): ${p.description}`).join('\n')}
- [Insights](${abs('/insights/')}): ${listPage.description}

## Insights

${posts.length ? posts.map(p => `- [${p.title}](${abs(`/insights/${p.slug}.md`)}): ${p.description}`).join('\n') : '- No articles published yet.'}

## Optional

- [Full text of this site](${abs('/llms-full.txt')}): every page and article in one file
- [Feed](${abs('/insights/feed.xml')}): new articles as they are published
`);
write('llms-full.txt', `# ${SITE.name}: full site text\n\n> ${SITE.description}\n\nSource: ${SITE.url} · Generated ${new Date().toISOString().slice(0, 10)}\n\n${core.map(p => `---\n\nURL: ${abs(p.path)}\n\n${text(p.body)}`).join('\n\n')}\n\n${posts.map(p => `---\n\nURL: ${abs(p.path)}\n\n${postMd(p)}`).join('\n\n')}\n`);

// ── social share images, one per article plus a default ──────────────────
try {
  const { Resvg } = await import('@resvg/resvg-js');
  const ot = (await import('opentype.js')).default;
  // A Buffer can sit inside a larger shared ArrayBuffer, so hand opentype.js an exact copy of the file bytes.
  const font = f => { const b = fs.readFileSync(f); return ot.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
  const f600 = font('src/fonts/hanken-grotesk-latin-600-normal.woff'), f400 = font('src/fonts/hanken-grotesk-latin-400-normal.woff');
  const logo = fs.readFileSync('public/assets/logo/hobia-wordmark-paper.svg', 'utf8'); const vb = logo.match(/viewBox="([^"]+)"/)[1]; const inner = logo.match(/<path[\s\S]*(?=<\/svg>)/)[0];
  // Glyph by glyph, with no font feature processing, so this works on any opentype.js version.
  const width = (f, s, size, track = 0) => [...s].reduce((w, ch) => w + f.charToGlyph(ch).advanceWidth * size / f.unitsPerEm + track * size, 0);
  const outline = (f, s, x, y, size, track = 0) => { let d = ''; for (const ch of s) { const g = f.charToGlyph(ch); d += g.getPath(x, y, size).toPathData(1); x += g.advanceWidth * size / f.unitsPerEm + track * size; } return d; };
  const wrap = (s, size, max) => { const out = []; let line = ''; for (const w of s.split(/\s+/)) { const t = line ? line + ' ' + w : w; if (width(f600, t, size, -0.02) > max && line) { out.push(line); line = w; } else line = t; } out.push(line); return out; };
  const og = (title, label) => { let size = 68, lines = wrap(title, size, 820); if (lines.length > 3) { size = 54; lines = wrap(title, size, 820); } lines = lines.slice(0, 4);
    const y0 = 330 - (lines.length - 1) * size * 0.55;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#04151D"/>
<svg x="80" y="72" width="151" height="46" viewBox="${vb}">${inner}</svg><rect x="80" y="160" width="1040" height="1" fill="#F3F6F5" opacity=".18"/><rect x="80" y="158" width="64" height="4" fill="#4CC9A0"/>
${lines.map((l, i) => `<path fill="#F3F6F5" d="${outline(f600, l, 80, y0 + i * size * 1.1, size, -0.02)}"/>`).join('')}
<path fill="#4CC9A0" d="${outline(f400, label, 80, 566, 24, 0.01)}"/><path d="M1000 630V470a60 60 0 0 1 120 0V630z" fill="#4CC9A0"/></svg>`;
    return new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng(); };
  write('assets/og/default.png', og('We build the software African businesses run on.', SITE.descriptor));
  for (const p of built.filter(p => !p.cover)) write(`assets/og/${p.slug}.png`, og(p.title, 'hobiahq.com/insights'));
} catch (e) { console.warn('share images skipped:', e.message); if (fs.existsSync('public/assets/og/default.png')) for (const p of built.filter(p => !p.cover)) fs.copyFileSync('public/assets/og/default.png', path.join(OUT, `assets/og/${p.slug}.png`)); }

// ── redirects from the export, after public/_redirects ───────────────────
// A renamed article's Markdown copy moves too: /insights/<old>.md -> /insights/<new>.md, when this build wrote <new>.md.
const ARTICLE_PATH = /^\/insights\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/;
const mdRedirect = r => {
  const from = r.from.match(ARTICLE_PATH), to = r.to.match(ARTICLE_PATH);
  return from && to && slugs.has(to[1]) ? `/insights/${from[1]}.md /insights/${to[1]}.md 301` : null;
};
if (exported.redirects.length) {
  const f = path.join(OUT, '_redirects'), cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  const lines = exported.redirects.flatMap(r => [`${r.from} ${r.to} 301`, mdRedirect(r)].filter(Boolean));
  fs.writeFileSync(f, (cur && !cur.endsWith('\n') ? cur + '\n' : cur) + lines.join('\n') + '\n');
}

console.log(`built ${allPages.length} pages, ${posts.length} listed article(s), ${all.length - posts.length} noindex -> ${OUT}/`);
