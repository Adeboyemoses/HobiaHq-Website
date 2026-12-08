// Site-wide settings and the shared page shell. Edit SITE to change facts that appear on every page.
import fs from 'fs';
import { esc, iso, fmtDate } from '../shared/format.mjs';
export { esc, iso, fmtDate };

export const SITE = {
  url: 'https://hobiahq.com',
  name: 'Hobia',
  legalName: 'Hobia Technologies Ltd.',
  rc: 'RC 1979341',
  descriptor: 'Software for African commerce',
  description: 'Hobia builds software for African commerce. We are the company behind Phaneum, one system for sales, stock, staff and reports in shops and restaurants.',
  email: 'connect@hobiahq.com',
  phone: '+234 806 754 4212',
  street: 'BLK H PLT B, 123 Assbifi Road, CBD Alausa',
  city: 'Ikeja', region: 'Lagos', country: 'NG', countryName: 'Nigeria',
  locale: 'en_NG', lang: 'en',
  phaneumUrl: 'https://phaneum.com/',
  // Cloudflare Turnstile SITE key (public, safe to commit). Leave empty to build forms without the check.
  // Can also be supplied at build time as TURNSTILE_SITE_KEY. The matching SECRET key lives only in Cloudflare.
  turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '0x4AAAAAAGkff8lc6qA_uWQq',
  linkedin: 'https://www.linkedin.com/company/hobiahq', // add the company page URL once it is live, e.g. https://www.linkedin.com/company/hobia
  // AI crawlers. true = every crawler may read the site, including ones that collect training data.
  // false = search and live-answer crawlers stay allowed, training crawlers are refused.
  allowAiTraining: true,
};

export const NAV = [
  ['Companies', '/companies/'], ['About', '/about/'], ['Insights', '/insights/'], ['Careers', '/careers/'],
];

export const abs = p => SITE.url + p;
const svgInline = (file, cls) => fs.readFileSync(`public/assets/logo/${file}`, 'utf8')
  .replace(/<\?xml[^>]*>\s*/, '').replace(/ width="[^"]*" height="[^"]*"/, '').replace(/ role="img"/, '')
  .replace(/<title>.*?<\/title>/, '').replace(/fill="#[0-9A-Fa-f]{6}"/g, 'fill="currentColor"').replace('<svg ', `<svg class="${cls}" aria-hidden="true" focusable="false" `);
export const LOGO = svgInline('hobia-wordmark-ink.svg', 'logo');
export const ENDORSE = svgInline('a-hobia-company-ink.svg', 'endorse');

// ── structured data ──────────────────────────────────────────────────────
export const orgLd = () => ({
  '@type': 'Organization', '@id': abs('/#organization'), name: SITE.name, legalName: SITE.legalName, url: abs('/'),
  logo: { '@type': 'ImageObject', url: abs('/icon-512.png'), width: 512, height: 512 },
  description: SITE.description, slogan: SITE.descriptor, email: SITE.email, telephone: SITE.phone,
  identifier: { '@type': 'PropertyValue', propertyID: 'CAC registration number', value: SITE.rc.replace('RC ', '') },
  address: { '@type': 'PostalAddress', streetAddress: SITE.street, addressLocality: SITE.city, addressRegion: SITE.region, addressCountry: SITE.country },
  areaServed: 'Africa',
  ...(SITE.linkedin ? { sameAs: [SITE.linkedin] } : {}),
  subOrganization: { '@type': 'Organization', name: 'Phaneum', url: SITE.phaneumUrl },
});
export const siteLd = () => ({ '@type': 'WebSite', '@id': abs('/#website'), url: abs('/'), name: SITE.name, description: SITE.descriptor, inLanguage: 'en', publisher: { '@id': abs('/#organization') } });
export const crumbsLd = trail => ({ '@type': 'BreadcrumbList', itemListElement: trail.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: abs(p) })) });
const ld = graph => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`;

// ── page shell ───────────────────────────────────────────────────────────
// page: { path, title, description, body, graph?, type?, image?, noindex?, head?, bodyClass?, article? }
export const shell = (page, assets) => {
  const title = page.path === '/' ? `${SITE.name} | ${SITE.descriptor}` : page.title.includes(SITE.name) ? page.title : `${page.title} | ${SITE.name}`;
  const image = abs(page.image || '/assets/og/default.png');
  const graph = [orgLd(), siteLd(), { '@type': page.ldType || 'WebPage', '@id': abs(page.path) + '#webpage', url: abs(page.path), name: page.title, description: page.description, isPartOf: { '@id': abs('/#website') }, about: { '@id': abs('/#organization') }, inLanguage: 'en' }, ...(page.graph || [])];
  const hasChallenge = Boolean(SITE.turnstileSiteKey) && String(page.body || '').includes('data-form');
  const cur = p => (page.path === p || (p !== '/' && page.path.startsWith(p)) ? ' aria-current="page"' : '');
  return `<!doctype html>
<html lang="${SITE.lang}" class="no-js">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'${hasChallenge ? ' https://challenges.cloudflare.com' : ''}; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'${hasChallenge ? ' https://challenges.cloudflare.com' : ''}; ${hasChallenge ? "frame-src https://challenges.cloudflare.com; " : ''}form-action 'self'; base-uri 'self'; object-src 'none'">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.description)}">
${page.noindex ? '<meta name="robots" content="noindex, follow">' : '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">'}
<link rel="canonical" href="${esc(page.canonical || abs(page.path))}">
<meta property="og:site_name" content="${SITE.name}">
<meta property="og:type" content="${page.type || 'website'}">
<meta property="og:title" content="${esc(page.title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:url" content="${abs(page.path)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="${esc(page.imageWidth || 1200)}">
<meta property="og:image:height" content="${esc(page.imageHeight || 630)}">
<meta property="og:locale" content="${SITE.locale}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(page.title)}">
<meta name="twitter:description" content="${esc(page.description)}">
<meta name="twitter:image" content="${esc(image)}">
${page.head || ''}
<link rel="alternate" type="application/atom+xml" title="${SITE.name} Insights" href="/insights/feed.xml">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#04151D">
<link rel="preload" href="/assets/fonts/hanken-grotesk-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/hanken-grotesk-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/${assets.css}">
${ld(graph)}
<script src="/assets/${assets.js}" defer></script>
${hasChallenge ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>' : ''}
</head>
<body class="${page.bodyClass || ''}">
<a class="skip" href="#main">Skip to content</a>
<header class="hdr">
  <div class="wrap hdr__in">
    <a class="hdr__logo" href="/" aria-label="Hobia, home">${LOGO}</a>
    <button class="hdr__btn" type="button" aria-expanded="false" aria-controls="nav">Menu</button>
    <nav id="nav" class="nav" aria-label="Main">
      ${NAV.map(([n, p]) => `<a href="${p}"${cur(p)}>${n}</a>`).join('\n      ')}
      <a class="nav__cta" href="/contact/"${cur('/contact/')}>Contact</a>
    </nav>
  </div>
</header>
<main id="main">
${page.body}
</main>
<footer class="ftr">
  <div class="wrap ftr__in">
    <div class="ftr__brand"><a href="/" aria-label="Hobia, home">${LOGO}</a><p>${SITE.descriptor}</p></div>
    <nav class="ftr__nav" aria-label="Footer">
      <div><h2>Company</h2><a href="/about/">About</a><a href="/companies/">Companies</a><a href="/careers/">Careers</a><a href="/contact/">Contact</a></div>
      <div><h2>Reading</h2><a href="/insights/">Insights</a><a href="/insights/feed.xml">Feed</a><a href="${SITE.phaneumUrl}" rel="noopener">Phaneum</a></div>
      <div><h2>Find us</h2><address>${SITE.street}<br>${SITE.city}, ${SITE.region}, ${SITE.countryName}<br><a href="mailto:${SITE.email}">${SITE.email}</a><br><a href="tel:${SITE.phone.replace(/\s/g, '')}">${SITE.phone}</a></address></div>
    </nav>
  </div>
  <div class="wrap ftr__legal"><span>© ${new Date().getUTCFullYear()} ${SITE.legalName} ${SITE.rc}</span><span>Lagos, Nigeria</span></div>
</footer>
</body>
</html>
`;
};

// ── small components ─────────────────────────────────────────────────────
export const rule = '<span class="rule" aria-hidden="true"></span>';
export const eyebrow = t => `<p class="eyebrow">${t}</p>`;
export const pageHead = (eb, h1, lead) => `<section class="phead"><div class="wrap">${eyebrow(eb)}<h1>${h1}</h1>${lead ? `<p class="lead">${lead}</p>` : ''}</div></section>`;
export const cta = (h, p, label = 'Talk to us', href = '/contact/') => `<section class="band"><div class="wrap band__in"><div><h2>${h}</h2><p>${p}</p></div><a class="btn btn--mint" href="${href}">${label}</a></div></section>`;
const postThumb = p => p.cover ? `<a class="post-thumb" href="${p.path}" tabindex="-1" aria-hidden="true"><img src="/media/${p.cover.key}" alt="" width="${p.cover.width}" height="${p.cover.height}" loading="lazy" decoding="async"></a>` : '';
export const postCard = p => `<article class="card post">${postThumb(p)}<p class="meta"><time datetime="${iso(p.date)}">${fmtDate(p.date)}</time><span>${p.minutes} min read</span></p><h3><a href="${p.path}">${esc(p.title)}</a></h3><p>${esc(p.description)}</p></article>`;
export const form = (source, roles) => `<form class="form" data-form action="/api/waitlist" method="post" novalidate>
  <input type="hidden" name="cr_reference" value="">
  <input type="hidden" name="loaded_at" value="">
  <input type="hidden" name="source" value="${source}">
  <div class="field"><label for="f-name">Your name</label><input id="f-name" name="name" type="text" autocomplete="name" maxlength="120"></div>
  <div class="field"><label for="f-email">Email address</label><input id="f-email" name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254"></div>
  <div class="field"><label for="f-role">I am writing as</label><select id="f-role" name="role">${roles.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
  <div class="field"><label for="f-msg">Message</label><textarea id="f-msg" name="message" rows="5" maxlength="4000"></textarea></div>
  ${SITE.turnstileSiteKey ? `<div class="field"><div data-turnstile data-sitekey="${SITE.turnstileSiteKey}" data-theme="light"></div></div>` : ''}
  <button class="btn btn--green" type="submit">Send message</button>
  <p class="form__note" data-form-note role="status" aria-live="polite">We read every message and reply within a couple of working days.</p>
  <noscript><p class="form__note">This form needs JavaScript. You can also write to <a href="mailto:${SITE.email}">${SITE.email}</a>.</p></noscript>
</form>`;
