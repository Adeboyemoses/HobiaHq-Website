// Article Markdown -> safe HTML. Pure ES module: runs in the Node build and in Cloudflare Pages Functions.
import { Marked } from 'marked';
import { esc } from './format.mjs';

const SITE_URL = 'https://hobiahq.com';

export const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const bodyStats = md => {
  const words = md.split(/\s+/).filter(Boolean).length;
  return { words, minutes: Math.max(1, Math.round(words / 220)) };
};

// Only http:, https:, mailto:, a leading "/" (not "//" or "/\") and "#" are allowed. Anything else is text only.
const safeHref = href => {
  const h = String(href ?? '').replace(/[\u0000- \u007f-\u009f]/g, '');
  if (/^(https?:|mailto:)/i.test(h)) return true;
  if (h.startsWith('/')) return !/^\/[\/\\]/.test(h);
  return h.startsWith('#');
};

const renderer = {
  html: () => '',
  heading({ tokens, depth }) { const text = this.parser.parseInline(tokens); return `<h${depth} id="${slugify(text.replace(/<[^>]+>/g, ''))}">${text}</h${depth}>\n`; },
  link({ href, title, tokens }) {
    const text = this.parser.parseInline(tokens);
    if (!safeHref(href)) return text;
    const ext = /^https?:\/\//i.test(href) && !href.startsWith(SITE_URL);
    return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' rel="noopener"' : ''}>${text}</a>`;
  },
  image({ href, title, text }) {
    if (!safeHref(href)) return esc(text);
    const q = href.indexOf('?'), src = q < 0 ? href : href.slice(0, q);
    const params = new URLSearchParams(q < 0 ? '' : href.slice(q + 1));
    const dim = k => /^\d{1,5}$/.test(params.get(k) || '') ? ` ${k === 'w' ? 'width' : 'height'}="${params.get(k)}"` : '';
    return `<figure><img src="${esc(src)}" alt="${esc(text)}"${dim('w')}${dim('h')} loading="lazy" decoding="async">${title ? `<figcaption>${esc(title)}</figcaption>` : ''}</figure>`;
  },
};

const md = new Marked({ gfm: true, renderer });
export const renderBody = markdown => md.parse(String(markdown ?? ''));
