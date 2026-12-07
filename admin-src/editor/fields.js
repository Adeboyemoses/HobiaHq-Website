/*
 * The article fields around the body: title, summary, "In short" points (main column) and address,
 * author, publish date, topics (side column). read() returns the form values; onChange fires on any edit.
 */
import { h, mount } from '../lib/dom.js';
import { LIMITS, validateSlug } from '../../shared/article-rules.js';
import { SUMMARY_RANGE } from '../../shared/seo-meter.js';
import { addTopics, authorOptions, SlugFollow } from '../lib/doc.js';
import { coverValue, isAcceptedType, TYPE_MESSAGE } from '../lib/imagemath.js';
import { openCropDialog } from './crop.js';
import { LOCKED_MESSAGE } from './dialog.js';

export function createFields({ form, slug, published, liveSlug, cover: savedCover, upload, onChange }) {
  const follow = new SlugFollow({ slug, title: form.title, published });
  let tags = [...form.tags];
  const changed = () => onChange();

  // ---- title and summary
  const title = h('input', { id: 'f-title', class: 'input--title', type: 'text', maxlength: String(LIMITS.title), value: form.title, autocomplete: 'off', required: true });
  const summary = h('textarea', { id: 'f-summary', rows: '3', maxlength: String(LIMITS.description), 'aria-describedby': 'f-summary-count' });
  summary.value = form.description;
  const summaryCount = h('p', { id: 'f-summary-count', class: 'hint' });
  const countSummary = () => { summaryCount.textContent = `${summary.value.trim().length} characters. ${SUMMARY_RANGE.min} to ${SUMMARY_RANGE.max} works best in search results.`; };
  countSummary();

  // ---- address (slug)
  const slugInput = h('input', { id: 'f-slug', type: 'text', maxlength: String(LIMITS.slug), value: slug, autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'f-slug-url f-slug-err' });
  const slugUrl = h('p', { id: 'f-slug-url', class: 'hint' });
  const slugErr = h('p', { id: 'f-slug-err', class: 'hint status--err', 'aria-live': 'polite' });
  const showUrl = () => {
    const s = slugInput.value;
    mount(slugUrl, 'Address: ', h('code', null, `/insights/${s}/`));
    if (liveSlug && liveSlug !== s) slugUrl.append(h('span', { class: 'sub' }, `Live now at /insights/${liveSlug}/. Publishing moves it and redirects the old address.`));
    slugErr.textContent = validateSlug(s) || '';
  };
  showUrl();

  title.addEventListener('input', () => {
    const next = follow.onTitle(title.value);
    if (next != null && next !== slugInput.value) { slugInput.value = next; showUrl(); }
    changed();
  });
  summary.addEventListener('input', () => { countSummary(); changed(); });
  slugInput.addEventListener('input', () => { follow.onSlug(slugInput.value); showUrl(); changed(); });

  // ---- author and date
  const author = h('select', { id: 'f-author' });
  const setAuthors = (editors) => {
    const current = author.value || form.author;
    mount(author, authorOptions(editors, current).map((n) => h('option', { value: n }, n)));
    author.value = current || 'Hobia';
  };
  setAuthors([]);
  author.addEventListener('change', changed);
  const date = h('input', { id: 'f-date', type: 'date', value: form.date, required: true });
  date.addEventListener('change', changed);
  date.addEventListener('input', changed);

  // ---- topics as chips
  const chipList = h('ul', { class: 'chips', 'aria-label': 'Topics' });
  const topicInput = h('input', { id: 'f-topic', type: 'text', maxlength: String(LIMITS.tag * 3), autocomplete: 'off', 'aria-describedby': 'f-topic-help' });
  const topicHelp = h('p', { id: 'f-topic-help', class: 'hint', 'aria-live': 'polite' });
  const topicHint = () => `Press Enter or type a comma to add. ${tags.length} of ${LIMITS.tags}.`;
  function renderChips() {
    mount(chipList, tags.map((t, i) => h('li', { class: 'chipx' }, h('span', null, t),
      h('button', { type: 'button', class: 'chipx__x', 'aria-label': `Remove topic ${t}`, onclick: () => {
        tags = tags.filter((_, j) => j !== i);
        renderChips(); topicHelp.textContent = topicHint(); changed();
        (chipList.querySelectorAll('button')[Math.min(i, tags.length - 1)] || topicInput).focus();
      } }, '×'))));
    topicInput.disabled = tags.length >= LIMITS.tags;
  }
  function commitTopics(refocus = true) {
    if (!topicInput.value.trim()) return;
    const r = addTopics(tags, topicInput.value);
    const grew = r.list.length !== tags.length;
    tags = r.list;
    topicInput.value = '';
    renderChips();
    topicHelp.textContent = r.error || topicHint();
    if (grew) changed();
    if (refocus && !topicInput.disabled) topicInput.focus();
  }
  topicInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commitTopics(); }
    else if (e.key === 'Backspace' && !topicInput.value && tags.length) chipList.querySelector('li:last-child button')?.focus();
  });
  topicInput.addEventListener('input', () => { if (topicInput.value.includes(',')) commitTopics(); });
  topicInput.addEventListener('blur', () => commitTopics(false));
  renderChips();
  topicHelp.textContent = topicHint();

  // ---- "In short" points
  const pointsList = h('ol', { class: 'points' });
  const addPoint = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => {
    const input = pointRow('');
    syncPoints();
    input.focus();
  } }, 'Add a point');
  function pointRow(value) {
    const n = pointsList.children.length + 1;
    const input = h('input', { type: 'text', maxlength: String(LIMITS.takeaway), value, autocomplete: 'off', 'aria-label': `In short, point ${n}` });
    input.addEventListener('input', changed);
    const li = h('li', { class: 'points__row' }, input,
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'aria-label': `Remove point ${n}`, onclick: () => {
        const rows = [...pointsList.children], idx = rows.indexOf(li);
        li.remove(); syncPoints(); changed();
        (pointsList.children[Math.min(idx, pointsList.children.length - 1)]?.querySelector('input') || addPoint).focus();
      } }, 'Remove'));
    pointsList.append(li);
    return input;
  }
  function syncPoints() {
    [...pointsList.children].forEach((li, i) => {
      li.querySelector('input').setAttribute('aria-label', `In short, point ${i + 1}`);
      li.querySelector('button').setAttribute('aria-label', `Remove point ${i + 1}`);
    });
    addPoint.disabled = pointsList.children.length >= LIMITS.takeaways;
  }
  form.takeaways.forEach((t) => pointRow(t));
  syncPoints();

  // ---- cover image: the photo is chosen and cropped in a dialog, then uploaded; it only counts once it has alt text
  let pending = savedCover ? { key: savedCover.key, width: savedCover.width, height: savedCover.height } : null;
  const coverFile = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
  const coverImg = h('img', { class: 'cover__img', alt: '', width: '1200', height: '630' });
  const coverAlt = h('input', { id: 'f-cover-alt', type: 'text', maxlength: '300', autocomplete: 'off', value: savedCover?.alt || '', 'aria-describedby': 'f-cover-help' });
  const coverHelp = h('p', { id: 'f-cover-help', class: 'hint', 'aria-live': 'polite' });
  const coverMsg = h('p', { class: 'hint status--err', role: 'alert', hidden: true });
  const chooseBtn = h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => coverFile.click() });
  const removeCover = h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => { pending = null; coverAlt.value = ''; showCover(); chooseBtn.focus(); changed(); } }, 'Remove cover');
  const coverDetails = h('div', { class: 'field' }, h('label', { for: 'f-cover-alt' }, 'Describe the cover photo'), coverAlt, coverHelp);
  function showCover() {
    coverImg.hidden = !pending;
    if (pending) coverImg.src = `/media/${pending.key}`;
    coverDetails.hidden = removeCover.hidden = !pending;
    chooseBtn.textContent = pending ? 'Replace cover photo' : 'Choose cover photo';
    coverHelp.textContent = coverAlt.value.trim()
      ? 'Read aloud by screen readers and shown if the photo cannot load.'
      : 'Required to publish. Say what the photo shows, for people who cannot see it.';
  }
  let closeCover = null;
  coverAlt.addEventListener('input', () => { showCover(); changed(); });
  coverFile.addEventListener('change', async () => {
    const file = coverFile.files[0];
    coverFile.value = '';
    coverMsg.hidden = true;
    if (!file) return;
    if (!isAcceptedType(file.type)) { coverMsg.textContent = TYPE_MESSAGE; coverMsg.hidden = false; return; }
    const res = await openCropDialog(file, { upload, returnFocus: chooseBtn, closeHook: (fn) => { closeCover = fn; } });
    closeCover = null;
    if (!res) return;
    if (chooseBtn.disabled) { coverMsg.textContent = LOCKED_MESSAGE; coverMsg.hidden = false; return; }
    pending = res;
    showCover();
    changed();
    coverAlt.focus();
  });
  showCover();
  const coverField = h('div', { class: 'field cover' }, h('p', { class: 'label' }, 'Cover image'),
    coverImg, coverMsg, coverDetails, h('div', { class: 'actions' }, chooseBtn, removeCover), coverFile);

  // ---- server-side messages (400 invalid_doc / invalid_slug)
  const problems = h('div', { class: 'problems', role: 'alert', hidden: true });
  function showProblems(messages) {
    const list = (messages || []).filter(Boolean);
    problems.hidden = !list.length;
    mount(problems, list.length ? [h('p', null, h('strong', null, 'The article could not be saved:')), h('ul', null, list.map((m) => h('li', null, m)))] : []);
  }
  const showSlugError = (msg) => { slugErr.textContent = msg || validateSlug(slugInput.value) || ''; };

  const field = (id, labelText, control, ...rest) => h('div', { class: 'field' }, h('label', { for: id }, labelText), control, ...rest);

  const main = h('div', { class: 'fields fields--main' },
    problems,
    field('f-title', 'Title', title),
    field('f-summary', 'Summary', summary, summaryCount),
    h('fieldset', { class: 'field fieldset' }, h('legend', null, 'In short'),
      h('p', { class: 'hint' }, `Up to ${LIMITS.takeaways} single-line points shown at the top of the article.`),
      pointsList, h('div', { class: 'actions' }, addPoint)));

  const slugField = field('f-slug', 'Address', slugInput, slugUrl, slugErr);   // shown inside the Search and sharing panel

  const side = h('div', { class: 'fields fields--side' },
    field('f-author', 'Author', author),
    field('f-date', 'Publish date', date),
    h('div', { class: 'field' }, h('label', { for: 'f-topic' }, 'Topics'), chipList, topicInput, topicHelp));

  function read() {
    return {
      form: {
        title: title.value, description: summary.value, date: date.value, author: author.value, tags: [...tags],
        takeaways: [...pointsList.querySelectorAll('input')].map((i) => i.value)
      },
      slug: slugInput.value.trim(),
      cover: coverValue(pending, coverAlt.value)
    };
  }

  /** Locks every field (after a conflict). */
  function setDisabled(flag) {
    if (flag) closeCover?.();
    for (const el of [...main.querySelectorAll('input,textarea,select,button'), ...side.querySelectorAll('input,textarea,select,button'), ...slugField.querySelectorAll('input'), ...coverField.querySelectorAll('input,button')]) el.disabled = flag;
  }

  return { main, side, slugField, cover: coverField, read, setAuthors, showProblems, showSlugError, setDisabled, focusTitle: () => title.focus() };
}
