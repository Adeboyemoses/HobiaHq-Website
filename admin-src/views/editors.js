/* Editors (admin only): who can sign in, add a person, rename one (the name is the byline), remove one after confirming. */
import { api } from '../api.js';
import { errorMessage } from '../lib/errors.js';
import { h, mount, statusLine } from '../lib/dom.js';

const ROLE = { admin: 'Admin', editor: 'Editor' };

export async function renderEditors(main, ctx) {
  if (ctx.me.role !== 'admin') {
    mount(main,
      h('div', { class: 'pagehead' }, h('h1', { tabindex: '-1' }, 'Editors')),
      h('div', { class: 'panel' }, h('p', null, 'Only an admin can manage editors.'), h('p', null, h('a', { href: '#/' }, 'Back to articles'))));
    return;
  }

  const status = statusLine();
  const listArea = h('div', { class: 'list-area' }, h('p', { class: 'muted' }, 'Loading editors.'));

  const email = h('input', { id: 'ed-email', name: 'email', type: 'email', required: true, autocomplete: 'off', spellcheck: 'false' });
  const name = h('input', { id: 'ed-name', name: 'name', type: 'text', required: true, maxlength: '120', autocomplete: 'off' });
  const role = h('select', { id: 'ed-role', name: 'role' }, h('option', { value: 'editor' }, 'Editor'), h('option', { value: 'admin' }, 'Admin'));
  const addBtn = h('button', { class: 'btn btn--green', type: 'submit' }, 'Add editor');

  const addForm = h('form', { class: 'panel addform', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (!email.value.trim() || !email.checkValidity()) { status.show('Enter a valid email address.', 'err'); email.focus(); return; }
    if (!name.value.trim()) { status.show('Enter a name.', 'err'); name.focus(); return; }
    addBtn.disabled = true; status.show('Adding.');
    try {
      const res = await api('/api/admin/editors', { method: 'POST', body: { email: email.value.trim(), name: name.value.trim(), role: role.value } });
      status.show(`Added ${res.editor.name} (${res.editor.email}). They can now sign in.`, 'ok');
      addForm.reset();
      await load();
    } catch (err) {
      status.show(errorMessage(err), 'err');
    } finally {
      addBtn.disabled = false;
    }
  } },
  h('h2', null, 'Add someone'),
  h('div', { class: 'grid3' },
    h('div', { class: 'field' }, h('label', { for: 'ed-email' }, 'Email address'), email),
    h('div', { class: 'field' }, h('label', { for: 'ed-name' }, 'Name (shown as author)'), name),
    h('div', { class: 'field' }, h('label', { for: 'ed-role' }, 'Role'), role)),
  h('p', { class: 'hint' }, 'Admins can also add and remove people.'),
  h('div', { class: 'actions' }, addBtn));

  mount(main,
    h('div', { class: 'pagehead' }, h('h1', { tabindex: '-1' }, 'Editors')),
    h('p', { class: 'muted' }, 'Only people on this list can sign in.'),
    status,
    listArea,
    addForm);

  function confirmRow(ed, tr) {
    const yes = h('button', { class: 'btn btn--danger btn--sm', type: 'button', onclick: async () => {
      yes.disabled = true; status.show(`Removing ${ed.name}.`);
      try {
        await api(`/api/admin/editors?email=${encodeURIComponent(ed.email)}`, { method: 'DELETE' });
        status.show(`Removed ${ed.name}. They have been signed out.`, 'ok');
        await load();
      } catch (err) {
        status.show(errorMessage(err), 'err');
        yes.disabled = false;
      }
    } }, 'Remove');
    const no = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => { tr.replaceWith(row(ed)); } }, 'Cancel');
    const confirmTr = h('tr', { class: 'confirm' },
      h('td', { colspan: '4' },
        h('div', { class: 'confirm__box' },
          h('p', null, 'Remove ', h('strong', null, ed.name), ` (${ed.email})? They will be signed out and can no longer sign in.`),
          h('div', { class: 'actions' }, yes, no))));
    tr.replaceWith(confirmTr);
    no.focus();
    // Cancel returns focus to the row's own Remove button.
    no.addEventListener('click', () => listArea.querySelector(`[data-email="${CSS.escape(ed.email)}"]`)?.focus());
  }

  /* Inline rename. The name is the default author of new articles; articles already written keep their author. */
  function renameRow(ed, tr) {
    const inputId = `rename-${ed.email.replace(/[^a-z0-9]/gi, '-')}`;
    const input = h('input', { id: inputId, type: 'text', required: true, maxlength: '120', autocomplete: 'off', value: ed.name || '' });
    const back = () => { const fresh = row(ed); confirmTr.replaceWith(fresh); fresh.querySelector('[data-rename]')?.focus(); };
    const save = h('button', { class: 'btn btn--green btn--sm', type: 'submit' }, 'Save name');
    const cancel = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: back }, 'Cancel');
    const form = h('form', { class: 'confirm__box', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const name = input.value.replace(/\s+/g, ' ').trim();
      if (!name) { status.show('Enter a name.', 'err'); input.focus(); return; }
      save.disabled = true; status.show('Saving the name.');
      try {
        const res = await api('/api/admin/editors', { method: 'PUT', body: { email: ed.email, name } });
        if (ed.email === ctx.me.email) ctx.me.name = res.editor.name;
        status.show(`Saved. New articles by ${res.editor.email} will show "${res.editor.name}" as the author. Articles already written keep their author.`, 'ok');
        await load();
      } catch (err) {
        status.show(errorMessage(err), 'err');
        save.disabled = false;
      }
    } },
    h('div', { class: 'field' }, h('label', { for: inputId }, `Name for ${ed.email} (shown as author)`), input),
    h('div', { class: 'actions' }, save, cancel));
    const confirmTr = h('tr', { class: 'rename' }, h('td', { colspan: '4' }, form));
    tr.replaceWith(confirmTr);
    input.focus();
  }

  function row(ed) {
    const self = ed.email === ctx.me.email;
    const label = ed.name || ed.email;
    const tr = h('tr', null,
      h('td', { 'data-label': 'Name' }, h('div', null, label, self ? h('span', { class: 'sub' }, 'You') : null)),
      h('td', { 'data-label': 'Email' }, ed.email),
      h('td', { 'data-label': 'Role' }, h('span', { class: `chip chip--${ed.role === 'admin' ? 'live' : 'draft'}` }, ROLE[ed.role] || ed.role)),
      h('td', { class: 'col-actions' },
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'data-rename': ed.email,
          'aria-label': `Rename ${label}`, onclick: () => renameRow(ed, tr) }, 'Rename'),
        self ? null : h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'data-email': ed.email,
          'aria-label': `Remove ${label}`, onclick: () => confirmRow(ed, tr) }, 'Remove')));
    return tr;
  }

  async function load() {
    let editors;
    try {
      ({ editors } = await api('/api/admin/editors'));
    } catch (err) {
      if (err.status === 401 || !ctx.alive()) return;
      mount(listArea, h('p', { class: 'status status--err', role: 'alert' }, errorMessage(err)));
      return;
    }
    if (!ctx.alive()) return;
    mount(listArea, h('table', { class: 'table' },
      h('caption', { class: 'sr-only' }, 'Editors'),
      h('thead', null, h('tr', null, ['Name', 'Email', 'Role'].map((t) => h('th', { scope: 'col' }, t)), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Actions')))),
      h('tbody', null, editors.map(row))));
  }

  await load();
}
