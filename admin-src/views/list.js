/* Article list: New article (inline title form), then every article with its status. */
import { api } from '../api.js';
import { errorMessage } from '../lib/errors.js';
import { relativeTime, formatDate } from '../lib/time.js';
import { editHref } from '../lib/route.js';
import { h, mount, statusLine } from '../lib/dom.js';

const STATUS = { draft: 'Draft', scheduled: 'Scheduled', live: 'Live' };

function chip(status) {
  const known = STATUS[status] ? status : 'draft';
  return h('span', { class: `chip chip--${known}` }, STATUS[known]);
}

function when(ms) {
  if (typeof ms !== 'number') return h('span', { class: 'muted' }, 'Unknown');
  const d = new Date(ms);
  return h('time', { datetime: d.toISOString(), title: `${formatDate(ms)}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` }, relativeTime(ms));
}

function row(a) {
  const title = a.title && a.title.trim() ? a.title : 'Untitled';
  const statusCell = [chip(a.status)];
  if (a.status === 'scheduled' && typeof a.publish_at === 'number') statusCell.push(h('span', { class: 'sub' }, a.publish_at <= Date.now() ? 'Going live now' : `Goes live ${relativeTime(a.publish_at)}`));
  return h('tr', null,
    h('td', { class: 'col-title', 'data-label': 'Title' }, h('div', null, h('a', { href: editHref(a.id) }, title), h('span', { class: 'sub' }, `/insights/${a.slug}/`))),
    h('td', { 'data-label': 'Status' }, h('div', null, statusCell)),
    h('td', { 'data-label': 'Author' }, a.author || 'Hobia'),
    h('td', { 'data-label': 'Updated' }, when(a.updated_at)));
}

export async function renderList(main, ctx) {
  const status = statusLine();
  const listArea = h('div', { class: 'list-area' }, h('p', { class: 'muted' }, 'Loading articles.'));

  const titleInput = h('input', { id: 'new-title', name: 'title', type: 'text', required: true, maxlength: '200', autocomplete: 'off' });
  const createBtn = h('button', { class: 'btn btn--green', type: 'submit' }, 'Create draft');
  const newForm = h('form', { class: 'panel newform', hidden: true, novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const title = titleInput.value.trim();
    if (!title) { status.show('Enter a title.', 'err'); titleInput.focus(); return; }
    createBtn.disabled = true; status.show('Creating.');
    try {
      const res = await api('/api/admin/articles', { method: 'POST', body: { title } });
      status.show('Draft created.', 'ok');
      ctx.navigate(editHref(res.article.id));
    } catch (err) {
      status.show(errorMessage(err), 'err');
      createBtn.disabled = false;
    }
  } },
  h('div', { class: 'field' }, h('label', { for: 'new-title' }, 'Title of the new article'), titleInput),
  h('div', { class: 'actions' },
    createBtn,
    h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => toggle(false) }, 'Cancel')));

  const newBtn = h('button', { class: 'btn btn--green', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'newform', onclick: () => toggle(newForm.hidden) }, 'New article');
  newForm.id = 'newform';

  function toggle(open) {
    newForm.hidden = !open;
    newBtn.setAttribute('aria-expanded', String(open));
    if (open) titleInput.focus();
    else { titleInput.value = ''; status.show(''); newBtn.focus(); }
  }

  mount(main,
    h('div', { class: 'pagehead' }, h('h1', { tabindex: '-1' }, 'Articles'), newBtn),
    newForm,
    status,
    listArea);

  let articles;
  try {
    ({ articles } = await api('/api/admin/articles'));
  } catch (err) {
    if (err.status === 401 || !ctx.alive()) return;
    mount(listArea, h('p', { class: 'status status--err', role: 'alert' }, errorMessage(err)));
    return;
  }
  if (!ctx.alive()) return;

  if (!articles.length) {
    mount(listArea, h('div', { class: 'panel empty' },
      h('h2', null, 'No articles yet'),
      h('p', null, 'Start your first one with New article. It stays a private draft until you publish it.')));
    return;
  }

  mount(listArea, h('table', { class: 'table' },
    h('caption', { class: 'sr-only' }, `${articles.length} article${articles.length === 1 ? '' : 's'}, most recently updated first`),
    h('thead', null, h('tr', null, ['Title', 'Status', 'Author', 'Updated'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, articles.map(row))));
}
