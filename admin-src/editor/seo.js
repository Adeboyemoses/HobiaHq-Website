/*
 * The "Search and sharing" panel: length meters for the title and summary, the address, an optional
 * canonical address, "hide from search engines", and live previews of the search result and the share card.
 * update() is called by the editor's debounced refreshPanel with the current doc and address.
 */
import { h, mount } from '../lib/dom.js';
import { validateCanonical, COVER_KEY_RE } from '../../shared/article-rules.js';
import { meter, TITLE_RANGE, SUMMARY_RANGE } from '../../shared/seo-meter.js';

const SUMMARY_CLAMP = 160;

/** What the search result preview shows. */
export function searchResult({ title, description, slug }) {
  const t = String(title ?? '').trim();
  const d = String(description ?? '').trim().replace(/\s+/g, ' ');
  return {
    title: t || 'Your article title',
    url: `hobiahq.com › insights › ${slug || '…'}`,
    summary: d.length > SUMMARY_CLAMP ? `${d.slice(0, SUMMARY_CLAMP - 1).trimEnd()}…` : d
  };
}

/** What the share card preview shows. image is null when there is no cover. */
export function shareCard({ title, description, cover }) {
  return {
    image: cover?.key && COVER_KEY_RE.test(cover.key) ? `/media/${cover.key}` : null,
    placeholder: 'The cover photo will appear here',
    title: String(title ?? '').trim() || 'Your article title',
    summary: String(description ?? '').trim(),
    domain: 'hobiahq.com'
  };
}

const STATE_TEXT = {
  short: (r) => `A bit short: aim for ${r.min} to ${r.max} characters`,
  good: () => 'Good length',
  long: (r) => `A bit long and may be cut off: aim for ${r.min} to ${r.max} characters`
};

function meterRow(id, label, range) {
  const bar = h('meter', { class: 'meter', min: '0', max: String(Math.round(range.max * 1.25)), low: String(range.min), high: String(range.max), optimum: String(Math.round((range.min + range.max) / 2)), 'aria-hidden': 'true' });
  const text = h('p', { class: 'hint meter__text', id });
  const row = h('div', { class: 'meterrow' }, h('p', { class: 'label' }, label), bar, text);
  row.update = (value) => {
    const m = meter(value, range);
    bar.value = Math.min(m.length, Number(bar.max));
    text.textContent = `${m.length} characters. ${STATE_TEXT[m.state](range)}.`;
    text.className = `hint meter__text meter__text--${m.state}`;
  };
  return row;
}

export function createSeo({ slugField, canonical, noindex, onChange }) {
  const titleMeter = meterRow('seo-title-meter', 'Title length', TITLE_RANGE);
  const summaryMeter = meterRow('seo-summary-meter', 'Summary length', SUMMARY_RANGE);

  const canonicalInput = h('input', { id: 'f-canonical', type: 'url', maxlength: '2000', value: canonical || '', autocomplete: 'off', spellcheck: 'false', placeholder: 'https://', 'aria-describedby': 'f-canonical-help f-canonical-err' });
  const canonicalErr = h('p', { id: 'f-canonical-err', class: 'hint status--err', 'aria-live': 'polite' });
  const showCanonical = () => {
    canonicalErr.textContent = validateCanonical(canonicalInput.value) ? 'Your other changes are saved. The original address is not saved until it is a valid https address. Publishing is blocked until it is fixed or emptied.' : '';
  };
  showCanonical();
  canonicalInput.addEventListener('input', () => { showCanonical(); onChange(); });

  const noindexBox = h('input', { id: 'f-noindex', type: 'checkbox' });
  noindexBox.checked = Boolean(noindex);
  noindexBox.addEventListener('change', onChange);

  const gTitle = h('p', { class: 'serp__title' });
  const gUrl = h('p', { class: 'serp__url' });
  const gSummary = h('p', { class: 'serp__summary' });
  const cardImg = h('img', { class: 'card__img', alt: '', width: '1200', height: '630' });
  let failedImage = null;
  cardImg.addEventListener('error', () => { failedImage = cardImg.getAttribute('src'); cardImg.hidden = true; cardPlaceholder.hidden = false; });
  const cardPlaceholder = h('div', { class: 'card__img card__img--empty' });
  const cardTitle = h('p', { class: 'card__title' });
  const cardSummary = h('p', { class: 'card__summary' });
  const cardDomain = h('p', { class: 'card__domain' });

  const element = h('section', { class: 'panel stack-sm seo', 'aria-labelledby': 'seo-h' },
    h('h2', { id: 'seo-h' }, 'Search and sharing'),
    titleMeter, summaryMeter,
    slugField,
    h('div', { class: 'field' }, h('label', { for: 'f-canonical' }, 'Original address (optional)'), canonicalInput,
      h('p', { id: 'f-canonical-help', class: 'hint' }, 'Only fill this in if the article was first published somewhere else. Leave it empty otherwise.'), canonicalErr),
    h('div', { class: 'field field--check' }, noindexBox, h('label', { for: 'f-noindex' }, 'Hide this article from search engines and from the Insights list')),
    h('p', { class: 'hint' }, 'Anyone with the link can still open it.'),
    h('div', { class: 'field' }, h('p', { class: 'label' }, 'How it may look in a search result'),
      h('div', { class: 'serp', 'aria-label': 'Search result preview' }, gTitle, gUrl, gSummary)),
    h('div', { class: 'field' }, h('p', { class: 'label' }, 'How it looks when shared'),
      h('div', { class: 'card', 'aria-label': 'Share card preview' }, cardImg, cardPlaceholder, h('div', { class: 'card__body' }, cardDomain, cardTitle, cardSummary))));

  /** state: { title, description, slug, cover } (the current doc and address). */
  function update({ title, description, slug, cover }) {
    titleMeter.update(title);
    summaryMeter.update(description);
    const r = searchResult({ title, description, slug });
    gTitle.textContent = r.title; gUrl.textContent = r.url; gSummary.textContent = r.summary;
    const c = shareCard({ title, description, cover });
    if (c.image) { if (cardImg.getAttribute('src') !== c.image) cardImg.src = c.image; } else cardImg.removeAttribute('src');
    failedImage = c.image && failedImage === c.image ? failedImage : null;
    const showImg = Boolean(c.image) && failedImage !== c.image;
    cardImg.hidden = !showImg;
    mount(cardPlaceholder, c.placeholder);
    cardPlaceholder.hidden = showImg;
    cardTitle.textContent = c.title; cardSummary.textContent = c.summary; cardDomain.textContent = c.domain;
  }

  function setDisabled(flag) {
    for (const el of element.querySelectorAll('input,button')) el.disabled = flag;
  }

  return { element, update, setDisabled, read: () => ({ canonical: canonicalInput.value, noindex: noindexBox.checked }) };
}
