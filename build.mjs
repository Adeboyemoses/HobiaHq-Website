// Builds the site into dist/.  Usage: node build.mjs [--drafts]
// --drafts also builds articles marked draft: true (for local preview only; those pages are set to noindex).
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { marked } from 'marked';
import matter from 'gray-matter';
import { SITE, shell, esc, abs, iso, fmtDate, rule, eyebrow, pageHead, cta, postCard, crumbsLd } from './src/site.mjs';
import { pages } from './src/pages.mjs';

const DRAFTS = process.argv.includes('--drafts');
const OUT = 'dist';
const write = (p, s) => { const f = path.join(OUT, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const hash = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 10);

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync('public', OUT, { recursive: true });

// ── assets, with a content hash in the file name so they can be cached for a year ──
const css = fs.readFileSync('src/styles.css', 'utf8'), js = fs.readFileSync('src/app.js', 'utf8');
const assets = { css: `styles.${hash(css)}.css`, js: `app.${hash(js)}.js` };
write(`assets/${assets.css}`, css); write(`assets/${assets.js}`, js);

// ── articles ─────────────────────────────────────────────────────────────
const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const renderer = new marked.Renderer();
renderer.heading = function ({ tokens, depth }) { const text = this.parser.parseInline(tokens); return `<h${depth} id="${slugify(text.replace(/<[^>]+>/g, ''))}">${text}</h${depth}>\n`; };
renderer.link = function ({ href, title, tokens }) { const text = this.parser.parseInline(tokens); const ext = /^https?:\/\//.test(href) && !href.startsWith(SITE.url); return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' rel="noopener"' : ''}>${text}</a>`; };
renderer.image = function ({ href, title, text }) { return `<figure><img src="${esc(href)}" alt="${esc(text)}" loading="lazy" decoding="async">${title ? `<figcaption>${esc(title)}</figcaption>` : ''}</figure>`; };
marked.use({ renderer, gfm: true });

const dir = 'content/insights';
const all = fs.readdirSync(dir).filter(f => f.endsWith('.md')).map(f => {
  const { data, content } = matter(fs.readFileSync(path.join(dir, f), 'utf8'));
  const slug = slugify(f.replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, ''));
  for (const k of ['title', 'description', 'date']) if (!data[k]) throw new Error(`${f}: missing "${k}" in the front matter`);
  const words = content.split(/\s+/).filter(Boolean).length;
  return { ...data, slug, path: `/insights/${slug}/`, md: content.trim(), html: marked.parse(content), words, minutes: Math.max(1, Math.round(words / 220)),
    author: data.author || 'Hobia', tags: data.tags || [], takeaways: data.takeaways || [], updated: data.updated || data.date, draft: Boolean(data.draft) };
}).sort((a, b) => new Date(b.date) - new Date(a.date));
const posts = all.filter(p => !p.draft);            // what the public site and every index lists
const built = DRAFTS ? all : posts;                 // what gets a page in this build
const slugs = new Set(); for (const p of all) { if (slugs.has(p.slug)) throw new Error(`two articles share the address ${p.path}`); slugs.add(p.slug); }

const postMd = p => `# ${p.title}\n\n> ${p.description}\n\nBy ${p.author} · ${fmtDate(p.date)} · ${abs(p.path)}\n\n${p.takeaways.length ? `## In short\n\n${p.takeaways.map(t => `- ${t}`).join('\n')}\n\n` : ''}${p.md}\n`;

const share = p => { const u = encodeURIComponent(abs(p.path)), t = encodeURIComponent(p.title); return `<a href="https://www.linkedin.com/sharing/share-offsite/?url=${u}" rel="noopener">LinkedIn</a><a href="https://x.com/intent/post?url=${u}&amp;text=${t}" rel="noopener">X</a><a href="mailto:?subject=${t}&amp;body=${u}">Email</a>`; };
const articlePage = (p, i, list) => {
  const newer = list[i - 1], older = list[i + 1];
  const personal = p.author !== 'Hobia' && p.author !== 'Hobia team';
  return { path: p.path, title: p.title, description: p.description, type: 'article', image: `/assets/og/${p.slug}.png`, noindex: p.draft, ldType: 'WebPage',
    head: `<meta property="article:published_time" content="${iso(p.date)}">\n<meta property="article:modified_time" content="${iso(p.updated)}">\n<meta name="author" content="${esc(p.author)}">\n${p.tags.map(t => `<meta property="article:tag" content="${esc(t)}">`).join('\n')}\n<link rel="alternate" type="text/markdown" href="/insights/${p.slug}.md">`,
    graph: [crumbsLd([['Home', '/'], ['Insights', '/insights/'], [p.title, p.path]]), {
      '@type': 'BlogPosting', '@id': abs(p.path) + '#article', mainEntityOfPage: { '@id': abs(p.path) + '#webpage' }, headline: p.title, description: p.description,
      datePublished: iso(p.date), dateModified: iso(p.updated), inLanguage: 'en', wordCount: p.words, keywords: p.tags.join(', '), isAccessibleForFree: true,
      image: abs(`/assets/og/${p.slug}.png`), url: abs(p.path),
      author: personal ? { '@type': 'Person', name: p.author, worksFor: { '@id': abs('/#organization') } } : { '@id': abs('/#organization') },
      publisher: { '@id': abs('/#organization') } }],
    body: `<article class="art">
<header class="phead phead--art"><div class="wrap wrap--read"><nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><a href="/insights/">Insights</a></nav>
${p.draft ? '<p class="draft">Draft. Not published.</p>' : ''}${p.tags[0] ? eyebrow(esc(p.tags[0])) : ''}<h1>${esc(p.title)}</h1><p class="lead">${esc(p.description)}</p>
<p class="meta"><span>${esc(p.author)}</span><time datetime="${iso(p.date)}">${fmtDate(p.date)}</time>${iso(p.updated) !== iso(p.date) ? `<span>Updated <time datetime="${iso(p.updated)}">${fmtDate(p.updated)}</time></span>` : ''}<span>${p.minutes} min read</span></p></div></header>
<div class="wrap wrap--read prose">
${p.takeaways.length ? `<aside class="short" aria-label="Summary"><h2>In short</h2><ul>${p.takeaways.map(t => `<li>${esc(t)}</li>`).join('')}</ul></aside>` : ''}
${p.html}
<footer class="art__foot">${p.tags.length ? `<p class="tags">${p.tags.map(t => `<span>${esc(t)}</span>`).join('')}</p>` : ''}<p class="share"><span>Share</span>${share(p)}<a href="/insights/${p.slug}.md">Read as Markdown</a></p></footer>
</div></article>
${newer || older ? `<section class="sec sec--white"><div class="wrap">${rule}${eyebrow('Keep reading')}<div class="g3 posts">${[newer, older].filter(Boolean).map(postCard).join('')}</div></div></section>` : ''}
${cta('Want to talk about this?', 'Investors, partners and press can reach us directly.')}` };
};

const listPage = { path: '/insights/', title: 'Insights', description: 'Notes from Hobia on building software for African commerce: what we are learning from shops, restaurants and the people who run them.', ldType: 'CollectionPage',
  graph: [crumbsLd([['Home', '/'], ['Insights', '/insights/']]), { '@type': 'Blog', '@id': abs('/insights/#blog'), name: 'Hobia Insights', url: abs('/insights/'), publisher: { '@id': abs('/#organization') }, blogPost: posts.map(p => ({ '@type': 'BlogPosting', headline: p.title, url: abs(p.path), datePublished: iso(p.date) })) }],
  body: `${pageHead('Insights', 'What we are learning.', 'Notes on building software for African commerce, from the counter up.')}
<section class="sec"><div class="wrap">${(DRAFTS ? all : posts).length ? `<div class="g3 posts">${(DRAFTS ? all : posts).map(postCard).join('')}</div>` : `<div class="card note"><h2>The first article is on its way.</h2><p>We publish when we have something worth your time. The <a href="/insights/feed.xml">feed</a> will carry it when it lands.</p></div>`}</div></section>` };

const allPages = [...pages(posts), listPage, ...built.map((p, i) => articlePage(p, i, built))];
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
  const f600 = ot.parse(fs.readFileSync('src/fonts/hanken-grotesk-latin-600-normal.woff').buffer), f400 = ot.parse(fs.readFileSync('src/fonts/hanken-grotesk-latin-400-normal.woff').buffer);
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
  for (const p of built) write(`assets/og/${p.slug}.png`, og(p.title, 'hobiahq.com/insights'));
} catch (e) { console.warn('share images skipped:', e.message); if (fs.existsSync('public/assets/og/default.png')) for (const p of built) fs.copyFileSync('public/assets/og/default.png', path.join(OUT, `assets/og/${p.slug}.png`)); }

console.log(`built ${allPages.length} pages, ${posts.length} published article(s), ${all.length - posts.length} draft(s)${DRAFTS ? ' (drafts included in this build)' : ''} -> ${OUT}/`);
