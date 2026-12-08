/*
 * Version history: a modal dialog (see dialog.js) with the saved versions on the left and a read-only preview on
 * the right. Choosing a version only fetches it; the editor's own content is never touched. Restoring is handed to
 * the editor (onRestore), which saves first and goes through the same queue as Publish.
 *
 * The body is shown the way Preview shows it: POST /api/admin/preview renders it with the public build's code and
 * it goes into a sandbox="" iframe. If that fails, the version's Markdown is shown in a read-only box instead.
 */
import { errorMessage } from '../lib/errors.js';
import { h, mount, statusLine } from '../lib/dom.js';
import { articleApi } from '../lib/ids.js';
import { versionRows } from '../lib/history.js';
import { openModal } from './dialog.js';

/**
 * @param {object} o
 * @param {string} o.id article id
 * @param {(path:string, opts?:object)=>Promise<any>} o.call the editor's call() (handles 401 sign-in)
 * @param {string} o.timeZone
 * @param {()=>string} o.getSlug the editor's current slug, for the preview
 * @param {(html:string)=>string} o.previewDocument builds the iframe srcdoc
 * @param {()=>boolean} o.locked true while the editor is locked by a conflict
 * @param {(versionId:number, doc:object)=>Promise<{ok:boolean, message?:string}>} o.onRestore
 */
export function createHistory({ id, call, timeZone, getSlug, previewDocument, locked, onRestore }) {
  let modal = null;
  let sync = null;   // re-reads the conflict lock while the dialog is open

  function open(returnFocus) {
    if (modal && !modal.closed) return;
    const note = statusLine();
    const listBox = h('div', { class: 'history__list' }, h('p', { class: 'muted' }, 'Loading versions.'));
    const preview = h('div', { class: 'history__preview' }, h('p', { class: 'muted' }, 'Choose a version to see it here.'));
    const restore = h('button', { class: 'btn btn--green btn--sm', type: 'button', disabled: true }, 'Restore this version');
    const closeBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => modal.close() }, 'Close');
    const lockedNote = h('p', { class: 'hint', hidden: !locked() }, 'Restore is switched off because someone else saved this article. Close this and copy your changes.');
    const content = h('div', { class: 'history' },
      h('p', { class: 'hint' }, 'Restoring puts the old text in the editor as a draft. The live article does not change until you publish. Your current text is saved as a version first, so you can come back to it. The last 30 versions are kept.'),
      lockedNote,
      h('div', { class: 'history__grid' },
        h('div', null, h('h3', { id: 'history-list-h' }, 'Versions'), listBox),
        h('div', null, h('h3', { id: 'history-prev-h' }, 'Preview (read only)'), preview)),
      h('div', { class: 'actions' }, restore, closeBtn),
      note);

    modal = openModal({ title: 'Version history', content, wide: true, returnFocus });
    let chosen = null;       // { id, doc } once loaded
    let seq = 0;             // a later choice cancels an earlier one still loading
    let busy = false;

    const setRestorable = () => { restore.disabled = busy || !chosen || locked(); closeBtn.disabled = busy; };
    sync = () => {
      if (modal.closed) return;
      lockedNote.hidden = !locked();
      setRestorable();
      if (locked()) note.show('Restore is off: someone else changed this article. Close this and copy your changes.', 'err');
    };
    // While a restore is running, Escape and Close do nothing, so a failure is always shown here.
    modal.dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });

    async function choose(row, button) {
      const mine = ++seq;
      chosen = null;
      setRestorable();
      for (const b of listBox.querySelectorAll('button')) b.setAttribute('aria-pressed', b === button ? 'true' : 'false');
      mount(preview, h('p', { class: 'muted' }, 'Loading this version.'));
      note.show('');
      let doc;
      try {
        ({ doc } = await call(`${articleApi(id, 'versions')}?version=${encodeURIComponent(row.id)}`));
      } catch (err) {
        if (mine !== seq || modal.closed) return;
        mount(preview, h('p', { class: 'status status--err', role: 'alert' }, err.status === 404
          ? 'That version is no longer available. Older versions are removed after the last 30.'
          : `Could not load this version: ${errorMessage(err)}`));
        return;
      }
      if (mine !== seq || modal.closed) return;
      chosen = { id: row.id, doc };
      setRestorable();
      await showDoc(doc, row, mine);
    }

    async function showDoc(doc, row, mine) {
      const summary = h('dl', { class: 'history__facts' },
        h('dt', null, 'Version'), h('dd', null, `${row.label}, ${row.when}, ${row.who}`),
        h('dt', null, 'Title'), h('dd', null, String(doc.title ?? '')),
        h('dt', null, 'Summary'), h('dd', null, String(doc.description ?? '')),
        h('dt', null, 'Topics'), h('dd', null, (Array.isArray(doc.tags) ? doc.tags : []).join(', ') || 'None'));
      const bodyBox = h('div', null, h('p', { class: 'muted' }, 'Rendering the article.'));
      mount(preview, summary, h('h4', null, 'Article body'), bodyBox);
      try {
        const { html } = await call('/api/admin/preview', { method: 'POST', body: { doc, slug: getSlug() } });
        if (mine !== seq || modal.closed) return;
        const frame = h('iframe', { class: 'preview__frame history__frame', title: 'Article body of this version', sandbox: '', referrerpolicy: 'no-referrer' });
        frame.srcdoc = previewDocument(String(html ?? ''));
        mount(bodyBox, frame);
      } catch {
        if (mine !== seq || modal.closed) return;
        const area = h('textarea', { class: 'history__md', readonly: true, rows: '14', 'aria-label': 'Article body of this version, as Markdown', spellcheck: 'false' });
        area.value = String(doc.body ?? '');
        mount(bodyBox, h('p', { class: 'hint' }, 'The formatted view is not available, so the Markdown is shown.'), area);
      }
    }

    restore.addEventListener('click', async () => {
      if (locked()) { sync(); return; }
      if (!chosen || busy) return;
      busy = true;
      setRestorable();
      note.show('Saving your current text, then restoring...');
      let res;
      try { res = await onRestore(chosen.id, chosen.doc); } catch (err) { res = { ok: false, message: errorMessage(err) }; }
      busy = false;
      if (res.ok) { modal.close(); return; }   // the editor reloads itself with the restored text
      setRestorable();
      note.show(res.message || 'Not restored.', 'err');
    });

    call(articleApi(id, 'versions')).then(({ versions }) => {
      if (modal.closed) return;
      const rows = versionRows(versions, timeZone);
      if (!rows.length) { mount(listBox, h('p', { class: 'muted' }, 'No saved versions yet. Use Save to make one.')); return; }
      mount(listBox, h('ul', { class: 'history__items', 'aria-labelledby': 'history-list-h' }, rows.map((row) => {
        const btn = h('button', { class: 'history__item', type: 'button', 'aria-pressed': 'false', onclick: () => choose(row, btn) },
          h('strong', null, row.label), h('span', null, row.when), h('span', { class: 'muted' }, row.who));
        return h('li', null, btn);
      })));
      const a = document.activeElement;
      if (a === modal.dialog || a === closeBtn) listBox.querySelector('button')?.focus();
    }).catch((err) => {
      if (modal.closed) return;
      mount(listBox, h('p', { class: 'status status--err', role: 'alert' }, `Could not load the history: ${errorMessage(err)}`));
      closeBtn.focus();
    });
    closeBtn.focus();
  }

  return { open, close: () => modal?.close(), refresh: () => sync?.() };
}
