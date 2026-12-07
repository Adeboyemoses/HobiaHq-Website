/*
 * The article editor: fields, the Tiptap body, autosave, Save, Preview and the publish panel.
 *
 * Saving: every server write goes through one queue, so there is never more than one request in flight and
 * each one carries the updated_at token from the last answer. Autosave runs 2 s after typing stops
 * (makeVersion:false); Save makes a version. A 409 stops all saving and offers a reload; nothing is overwritten.
 * Opening an article sends no PUT: "dirty" is measured against the editor's own serialisation at load.
 *
 * Nothing typed is thrown away: a 401 opens sign-in over the editor and retries the same request; a lost
 * response (network error) is checked against the server before deciding saved, unsaved or conflict; a
 * conflict locks the editor and shows the unsaved version to copy before any reload.
 */
import { api, uploadImage } from '../api.js';
import { errorMessage } from '../lib/errors.js';
import { h, mount, statusLine } from '../lib/dom.js';
import { articleApi } from '../lib/ids.js';
import { scheduleAt, formatScheduled, toLocalInputs, stillSchedulable, SCHEDULE_PASSED_MESSAGE } from '../lib/time.js';
import { formFromDoc, docFromForm, sendableDoc } from '../lib/doc.js';
import { initialSave, reduceSave, saveStatus } from '../lib/savestate.js';
import { reconcileLostSave, unsavedText } from '../lib/recover.js';
import { restoredMatches, hasUnpublishedChanges } from '../lib/history.js';
import { checklist, validateCanonical } from '../../shared/article-rules.js';
import { createBodyEditor, getMarkdown } from '../editor/tiptap.js';
import { createToolbar } from '../editor/toolbar.js';
import { createFields } from '../editor/fields.js';
import { createSeo } from '../editor/seo.js';
import { createHistory } from '../editor/history.js';

const AUTOSAVE_MS = 2000;
const LOCKED_RESTORE = 'Someone else changed this article. Close this and copy your changes.';
const TIME_ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
const STATUS = { draft: 'Draft', scheduled: 'Scheduled', live: 'Live' };

const DEPLOY_NOTE = {
  failed: 'The site rebuild could not be started, so the public site has not changed yet. Try again, or ask an admin to check the deploy settings.',
  skipped: 'No site rebuild is set up here (deploy skipped), so the public site will not change yet.'
};

function notFoundView(main) {
  mount(main,
    h('div', { class: 'pagehead' }, h('h1', { tabindex: '-1' }, 'Article not found')),
    h('div', { class: 'panel' }, h('p', null, 'This article does not exist or was deleted.'), h('p', null, h('a', { href: '#/' }, 'Back to articles'))));
}

function previewDocument(articleHtml) {
  // The preview HTML is rendered by the server with the same code as the public build. It goes into a
  // sandbox="" iframe (no scripts, opaque origin) via srcdoc; the stylesheet is the live site's own.
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Preview</title><link rel="stylesheet" href="/admin/site.css"></head><body><main id="main">' + articleHtml + '</main></body></html>';
}

// After a restore the editor is rebuilt from the server's answer (every field, the cover, the body, the token and
// the save state start fresh): the old view is torn down by ctx.reload() and this hands the new one its article.
let handoff = null;

export async function renderEditor(main, ctx, id) {
  mount(main, h('div', { class: 'pagehead' }, h('h1', { tabindex: '-1' }, 'Edit article')), h('p', { class: 'muted' }, 'Loading the article.'));

  let article;
  const handed = handoff && handoff.id === id ? handoff : null;
  handoff = null;
  try {
    if (handed) article = handed.article;
    else ({ article } = await api(articleApi(id)));
  } catch (err) {
    if (!ctx.alive() || err.status === 401) return;
    if (err.status === 404) { notFoundView(main); return; }
    mount(main, h('div', { class: 'pagehead' }, h('h1', { tabindex: '-1' }, 'Edit article')), h('p', { class: 'status status--err', role: 'alert' }, errorMessage(err)));
    return;
  }
  if (!ctx.alive()) return;

  const base = article.working;
  let save = initialSave(article.updated_at);
  let timer = null;
  let queue = Promise.resolve();
  let savedSnap = '';
  let dialog = null;
  let panelTimer = null;

  /* api() for this view: a 401 keeps the editor mounted, asks for sign-in over it, then retries once. */
  async function withReauth(run) {
    try {
      return await run();
    } catch (err) {
      if (err.status !== 401 || !ctx.alive()) throw err;
      status.show('Your session has ended. Sign in again to keep saving. Your changes are still here.', 'err');
      await ctx.reauth();
      return run();
    }
  }
  const call = (path, opts = {}) => withReauth(() => api(path, { ...opts, quiet401: true }));
  const upload = (blob) => withReauth(() => uploadImage(blob, { quiet401: true }));

  // ---- building blocks
  const status = statusLine();
  const reloadBtn = h('button', { class: 'btn btn--green btn--sm', type: 'button', hidden: true, onclick: () => reload() }, 'Reload');
  const conflictBox = h('section', { class: 'panel conflict', hidden: true, 'aria-labelledby': 'conflict-h' });
  const saveBtn = h('button', { class: 'btn btn--green', type: 'button', onclick: () => saveNow() }, 'Save');
  const previewBtn = h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => openPreview() }, 'Preview');
  let historyView = null;
  const historyBtn = h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => historyView.open(historyBtn) }, 'History');

  const fields = createFields({
    form: formFromDoc(base), slug: article.slug,
    published: article.published_at != null || article.live != null,
    liveSlug: article.live?.slug || null,
    cover: base.cover || null, upload,
    onChange
  });

  const surface = h('div', { class: 'editor__body', id: 'body-surface' });
  const toolbar = createToolbar({ getEditor: () => editor, surfaceId: 'body-editor', upload });
  const editor = createBodyEditor({
    element: surface, markdown: base.body || '', label: 'Article body',
    onUpdate: () => onChange(),
    onSelection: (ed) => toolbar.update(ed)
  });
  editor.view.dom.id = 'body-editor';
  editor.view.dom.addEventListener('keydown', toolbar.onEditorKey);
  toolbar.update(editor);

  const seo = createSeo({ slugField: fields.slugField, canonical: base.canonical, noindex: base.noindex, onChange });

  const current = () => {
    const { form, slug, cover } = fields.read();
    return { doc: docFromForm({ ...base, cover }, { ...form, ...seo.read() }, getMarkdown(editor)), slug };
  };
  // What would go to the server: an invalid typed canonical is replaced by the stored one (see sendableDoc).
  const storedCanonical = () => article.working?.canonical ?? null;
  const sentState = () => { const c = current(); return { doc: sendableDoc(c.doc, storedCanonical()), slug: c.slug }; };
  savedSnap = JSON.stringify(current());

  // ---- publish panel
  const chip = h('span', { class: 'chip' });
  const liveLine = h('p', { class: 'hint' });
  const changesLine = h('p', { class: 'hint', hidden: true }, 'The draft has changes that are not on the site yet. Publish to put them live.');
  const checks = h('ul', { class: 'checks', id: 'pub-checks', 'aria-label': 'Before publishing' });
  const publishBtn = h('button', { class: 'btn btn--green', type: 'button', 'aria-describedby': 'pub-checks pub-status', onclick: () => publish() }, 'Publish');
  const pubStatus = statusLine();
  const unpublishBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => confirmUnpublish() }, 'Unpublish');
  const unpublishBox = h('div', { class: 'confirm__box confirm__box--stack', hidden: true });

  // Schedule: a date and a time in the editor's own time zone, sent as UTC. Not offered once the article is live.
  const dateInput = h('input', { id: 'sched-date', type: 'date', min: toLocalInputs(Date.now(), TIME_ZONE).date, 'aria-describedby': 'sched-hint' });
  const timeInput = h('input', { id: 'sched-time', type: 'time', 'aria-describedby': 'sched-hint' });
  const scheduleBtn = h('button', { class: 'btn btn--ghost', type: 'button', 'aria-describedby': 'pub-checks pub-status', onclick: () => schedule() }, 'Schedule');
  const cancelScheduleBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => cancelSchedule() }, 'Cancel schedule');
  const dueNote = h('p', { class: 'hint', hidden: true }, 'This article is about to go live; it is waiting for the next deploy.');
  const scheduleBox = h('div', { class: 'stack-sm', role: 'group', 'aria-labelledby': 'sched-h' },
    h('h3', { id: 'sched-h' }, 'Schedule'),
    h('div', { class: 'field' }, h('label', { for: 'sched-date' }, 'Date'), dateInput),
    h('div', { class: 'field' }, h('label', { for: 'sched-time' }, 'Time'), timeInput),
    h('p', { class: 'hint', id: 'sched-hint' }, `In your time zone (${TIME_ZONE.replace(/_/g, ' ')}). Goes live within about 15 minutes after this time, plus build time.`),
    h('div', { class: 'actions' }, scheduleBtn, cancelScheduleBtn));
  if (article.status === 'scheduled' && typeof article.publish_at === 'number') {
    ({ date: dateInput.value, time: timeInput.value } = toLocalInputs(article.publish_at, TIME_ZONE));
  }

  function refreshPanel() {
    const st = STATUS[article.status] ? article.status : 'draft';
    chip.className = `chip chip--${st}`;
    chip.textContent = STATUS[st];
    if (st === 'scheduled' && typeof article.publish_at === 'number') {
      mount(liveLine, article.publish_at > Date.now()
        ? `Scheduled for ${formatScheduled(article.publish_at, TIME_ZONE)}. It goes live within about 15 minutes after that, plus build time.`
        : `Scheduled for ${formatScheduled(article.publish_at, TIME_ZONE)}. It goes live when the next site build finishes.`);
    } else if (article.live) {
      const path = `/insights/${article.live.slug}/`;
      mount(liveLine, 'On the site at ', h('a', { href: path, target: '_blank', rel: 'noopener' }, path));
    } else mount(liveLine, 'Not on the site.');
    changesLine.hidden = !hasUnpublishedChanges(article.live, article.working);
    const { doc, slug } = current();
    seo.update({ title: doc.title, description: doc.description, slug, cover: doc.cover });
    const { blocking, warnings } = checklist(doc);
    if (validateCanonical(doc.canonical)) blocking.push('The original address is not a valid https address.');
    if (article.live && doc.noindex && !article.live.noindex) warnings.push('This article is live. Hiding it removes it from the Insights list and search on the next publish.');
    mount(checks,
      blocking.map((t) => h('li', { class: 'check check--block' }, h('span', { class: 'check__tag' }, 'Blocks publishing'), t)),
      warnings.map((t) => h('li', { class: 'check check--warn' }, h('span', { class: 'check__tag' }, 'Suggestion'), t)),
      !blocking.length && !warnings.length ? h('li', { class: 'check check--ok' }, 'Ready to publish.') : null);
    publishBtn.textContent = st === 'scheduled' ? 'Publish now' : article.live ? 'Publish changes' : 'Publish';
    publishBtn.disabled = blocking.length > 0 || save.conflict;
    const due = st === 'scheduled' && typeof article.publish_at === 'number' && article.publish_at <= Date.now();
    scheduleBox.hidden = st === 'live' || due;   // due: the server would refuse a reschedule (409)
    dueNote.hidden = !due;
    scheduleBtn.textContent = st === 'scheduled' ? 'Reschedule' : 'Schedule';
    scheduleBtn.disabled = blocking.length > 0 || save.conflict;
    dateInput.disabled = timeInput.disabled = save.conflict;
    cancelScheduleBtn.hidden = st !== 'scheduled';
    cancelScheduleBtn.disabled = save.conflict;
    unpublishBtn.hidden = !article.live || st === 'scheduled';   // a scheduled article is cancelled, not unpublished
    if (unpublishBtn.hidden) unpublishBox.hidden = true;
  }
  pubStatus.id = 'pub-status';

  function dispatch(event) {
    save = reduceSave(save, event);
    const { text, tone } = saveStatus(save);
    status.show(text, tone);
    reloadBtn.hidden = !save.conflict;
    saveBtn.disabled = save.conflict;
    if (save.conflict) { clearTimeout(timer); refreshPanel(); }
  }

  // ---- conflict: lock the editor, keep the local version visible and copyable
  const hasLocalChanges = () => JSON.stringify(current()) !== savedSnap;

  function reload() {
    if (hasLocalChanges() && !window.confirm('Reload and lose your unsaved changes? Copy them first if you need them.')) return;
    ctx.reload();
  }

  function enterConflict() {
    dispatch({ type: 'conflict' });
    historyView?.refresh();
    editor.setEditable(false);
    fields.setDisabled(true);
    seo.setDisabled(true);
    toolbar.setDisabled(true);
    if (!hasLocalChanges()) return;
    const { doc, slug } = current();
    const text = unsavedText(doc, slug);
    const area = h('textarea', { class: 'conflict__text', readonly: true, rows: '12', 'aria-labelledby': 'conflict-h', spellcheck: 'false' });
    area.value = text;
    const note = statusLine();
    const copy = h('button', { class: 'btn btn--green btn--sm', type: 'button', onclick: async () => {
      try {
        await navigator.clipboard.writeText(text);
        note.show('Copied. Paste it somewhere safe, then reload.', 'ok');
      } catch {
        area.focus();
        area.select();
        note.show('Press Ctrl+C (Cmd+C on a Mac) to copy the selected text.');
      }
    } }, 'Copy my changes');
    mount(conflictBox,
      h('h2', { id: 'conflict-h' }, 'Your unsaved changes'),
      h('p', null, 'Someone else saved this article while you were editing, so your version below was not saved. Copy it before you reload.'),
      area,
      h('div', { class: 'actions' }, copy, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => reload() }, 'Reload their version')),
      note);
    conflictBox.hidden = false;
    copy.focus();
  }

  // ---- change tracking and autosave
  function schedulePanel() {
    clearTimeout(panelTimer);
    panelTimer = setTimeout(() => { if (ctx.alive()) refreshPanel(); }, 150);
  }

  function onChange() {
    if (save.conflict) return;
    const snap = JSON.stringify(current());
    if (snap === savedSnap && !save.saving) { if (save.dirty) dispatch({ type: 'clean' }); }
    else dispatch({ type: 'edit' });
    schedulePanel();
    clearTimeout(timer);
    if (save.dirty && JSON.stringify(sentState()) !== savedSnap) timer = setTimeout(autosave, AUTOSAVE_MS);
  }

  function enqueue(fn) {
    const p = queue.then(fn);
    queue = p.catch(() => {});
    return p;
  }

  const canonicalBad = () => Boolean(validateCanonical(current().doc.canonical));
  const CANON_MSG = 'The original address must start with https:// (or be empty) before this can be previewed or published. Your other changes are saved.';

  function autosave() {
    if (!save.dirty || save.conflict || !save.retry || !ctx.alive()) return;
    enqueue(() => (save.dirty && !save.conflict && save.retry && JSON.stringify(sentState()) !== savedSnap ? doSave(false) : true));
  }

  async function doSave(makeVersion) {
    if (save.conflict || !ctx.alive()) return false;
    clearTimeout(timer);
    const { doc, slug } = sentState();
    const snap = JSON.stringify({ doc, slug });
    const sentToken = save.token;
    dispatch({ type: 'start' });
    const saved = (serverArticle) => {
      article = serverArticle;
      savedSnap = snap;
      dispatch({ type: 'ok', token: serverArticle.updated_at, at: Date.now() });
      fields.showProblems([]);
      fields.showSlugError(null);
      if (save.dirty && JSON.stringify(current()) === savedSnap) dispatch({ type: 'clean' });
      if (!save.dirty && JSON.stringify(current()) !== savedSnap) dispatch({ type: 'edit' });   // a typed canonical that cannot be saved yet
      if (save.dirty && JSON.stringify(sentState()) !== savedSnap) timer = setTimeout(autosave, AUTOSAVE_MS);
      refreshPanel();
      return true;
    };
    try {
      const res = await call(articleApi(id), { method: 'PUT', body: { doc, slug, expectedUpdatedAt: sentToken, makeVersion } });
      return saved(res.article);
    } catch (err) {
      if (err.status === 409 && err.code === 'conflict') { enterConflict(); return false; }
      if (err.status === 0) {
        // The answer was lost, but the write may have landed. Ask the server before calling it a failure.
        let server = null;
        try { ({ article: server } = await call(articleApi(id))); } catch { /* still offline */ }
        const r = reconcileLostSave({ sent: { doc, slug }, sentToken, server });
        if (r.kind === 'saved') return saved(server);
        if (r.kind === 'conflict') { enterConflict(); return false; }
      }
      dispatch({ type: 'fail', message: errorMessage(err) });
      if (err.code === 'invalid_doc') fields.showProblems(err.messages);
      if (err.code === 'invalid_slug') fields.showSlugError(errorMessage(err));
      return false;
    }
  }

  function saveNow() {
    if (save.conflict) return;
    saveBtn.disabled = true;
    enqueue(() => doSave(true)).finally(() => { saveBtn.disabled = save.conflict; });
  }

  // ---- publish and unpublish
  function deployNote(deploy) {
    return DEPLOY_NOTE[deploy] || null;
  }

  /* Publish now (no `at`) or schedule (`at` = UTC ISO). Both save first, in the same queue, then POST /publish. */
  function publish(at = null) {
    if (save.conflict) return;
    const verb = at ? 'scheduled' : 'published';
    if (canonicalBad()) { pubStatus.show(`Not ${verb}. ${CANON_MSG}`, 'err'); return; }
    publishBtn.disabled = true;
    scheduleBtn.disabled = true;
    pubStatus.show(`Saving before ${at ? 'scheduling' : 'publishing'}...`);
    enqueue(async () => {
      if (save.conflict) return;
      if (save.dirty || JSON.stringify(current()) !== savedSnap) {
        if (!(await doSave(false))) { pubStatus.show(`Not ${verb}: the article could not be saved first.`, 'err'); return; }
      }
      if (at && !stillSchedulable(at)) { pubStatus.show(SCHEDULE_PASSED_MESSAGE, 'err'); return; }   // the save took long enough to pass it
      pubStatus.show(at ? 'Scheduling...' : 'Publishing...');
      try {
        const res = await call(articleApi(id, 'publish'), { method: 'POST', body: at ? { expectedUpdatedAt: save.token, at } : { expectedUpdatedAt: save.token } });
        article = res.article;
        dispatch({ type: 'token', token: res.article.updated_at });
        const note = deployNote(res.deploy);
        if (at && res.article.status === 'scheduled') {
          const when = `Scheduled for ${formatScheduled(Date.parse(at), TIME_ZONE)}.`;
          // A failed rebuild here does not stop the schedule, but it usually means the deploy token needs attention.
          if (res.deploy === 'failed') pubStatus.show(`${when} Warning: ${note}`, 'warn');
          else pubStatus.show(`${when} It goes live within about 15 minutes after that, plus build time.`, 'ok');
          return;
        }
        if (note) pubStatus.show(`Published in the admin. Warning: ${note}`, 'warn');
        else pubStatus.show('Publishing... live in about two minutes.', 'ok');
      } catch (err) {
        if (err.status === 409 && err.code === 'conflict') { pubStatus.show(`Not ${verb}.`, 'err'); enterConflict(); return; }
        if (err.code === 'blocked' && Array.isArray(err.data?.blocking)) {
          pubStatus.show(`Not ${verb}. ${err.data.blocking.join(' ')}`, 'err');
          return;
        }
        pubStatus.show(`Not ${verb}. ${errorMessage(err)}`, 'err');
      }
    }).finally(refreshPanel);
  }

  function schedule() {
    if (save.conflict) return;
    const r = scheduleAt(dateInput.value, timeInput.value, TIME_ZONE);
    if (!r.ok) { pubStatus.show(r.message, 'err'); (dateInput.value ? timeInput : dateInput).focus(); return; }
    publish(r.iso);
  }

  function cancelSchedule() {
    if (save.conflict) return;
    cancelScheduleBtn.disabled = true;
    pubStatus.show('Cancelling the schedule...');
    enqueue(async () => {
      if (save.conflict) return;
      try {
        const res = await call(articleApi(id, 'unpublish'), { method: 'POST' });
        article = res.article;
        dispatch({ type: 'token', token: res.article.updated_at });
        if (res.deploy === 'failed') pubStatus.show(`Schedule cancelled. The article is a draft again. Warning: ${deployNote(res.deploy)}`, 'warn');
        else pubStatus.show('Schedule cancelled. The article is a draft again.', 'ok');
        scheduleBtn.focus();
      } catch (err) {
        // The unpublish endpoint takes no expectedUpdatedAt, so a 'conflict' is not expected here.
        pubStatus.show(`The schedule was not cancelled. ${errorMessage(err)}`, 'err');
      }
    }).finally(refreshPanel);
  }

  function confirmUnpublish() {
    const yes = h('button', { class: 'btn btn--danger btn--sm', type: 'button', onclick: () => {
      yes.disabled = true;
      pubStatus.show('Unpublishing...');
      enqueue(async () => {
        try {
          const res = await call(articleApi(id, 'unpublish'), { method: 'POST' });
          article = res.article;
          dispatch({ type: 'token', token: res.article.updated_at });
          const note = deployNote(res.deploy);
          pubStatus.show(note ? `Unpublished in the admin. Warning: ${note}` : 'Unpublished. The article leaves the site in about two minutes.', note ? 'warn' : 'ok');
          unpublishBox.hidden = true;
          publishBtn.focus();
        } catch (err) {
          pubStatus.show(errorMessage(err), 'err');
          yes.disabled = false;
        }
      }).finally(refreshPanel);
    } }, 'Unpublish');
    const no = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => { unpublishBox.hidden = true; unpublishBtn.focus(); } }, 'Cancel');
    mount(unpublishBox,
      h('p', null, 'Take this article off the site? Its address stops working. The text stays here as a draft.'),
      h('div', { class: 'actions' }, yes, no));
    unpublishBox.hidden = false;
    no.focus();
  }

  // ---- preview
  async function openPreview() {
    previewBtn.disabled = true;
    const { doc, slug } = current();
    if (validateCanonical(doc.canonical)) { previewBtn.disabled = false; status.show(CANON_MSG, 'err'); return; }
    let html;
    try {
      ({ html } = await call('/api/admin/preview', { method: 'POST', body: { doc, slug } }));
    } catch (err) {
      previewBtn.disabled = false;
      if (err.code === 'invalid_doc') fields.showProblems(err.messages);
      status.show(`Could not show the preview: ${errorMessage(err)}`, 'err');
      return;
    }
    previewBtn.disabled = false;
    if (!ctx.alive()) return;
    const frame = h('iframe', { class: 'preview__frame', title: 'Article preview', sandbox: '', referrerpolicy: 'no-referrer' });
    frame.srcdoc = previewDocument(String(html ?? ''));
    const close = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => dialog.close() }, 'Close preview');
    dialog?.remove();
    dialog = h('dialog', { class: 'preview', 'aria-labelledby': 'preview-title' },
      h('div', { class: 'preview__head' }, h('h2', { id: 'preview-title' }, 'Preview'), h('p', { class: 'hint' }, 'As it will look on the site. Links are not clickable here.'), close),
      frame);
    dialog.addEventListener('close', () => { dialog.remove(); dialog = null; previewBtn.focus(); });
    document.body.append(dialog);
    dialog.showModal();   // modal: the rest of the page is inert, Escape closes
    close.focus();
  }

  // ---- version history: restore
  const RESTORE_NOT_DONE = 'Not restored. Nothing was changed.';
  historyView = createHistory({
    id, call, timeZone: TIME_ZONE, previewDocument, locked: () => save.conflict,
    getSlug: () => fields.read().slug,
    onRestore: (versionId, versionDoc) => enqueue(async () => {
      // Same queue as autosave and Publish, so none of them can interleave with the restore.
      if (save.conflict) return { ok: false, message: `${RESTORE_NOT_DONE} ${LOCKED_RESTORE}` };
      // A typed address that is not valid is never saved, so restoring would silently throw it away.
      if (canonicalBad()) return { ok: false, message: `${RESTORE_NOT_DONE} The original address must start with https:// (or be empty) first; fix it, then restore.` };
      // Unsaved edits are saved first. The server then keeps the saved text as a version (unless the newest version
      // already is it) in the same batch as the restore, so pruning the oldest version cannot lose the target.
      if ((save.dirty || JSON.stringify(current()) !== savedSnap) && !(await doSave(false))) return { ok: false, message: save.conflict ? `${RESTORE_NOT_DONE} ${LOCKED_RESTORE}` : `${RESTORE_NOT_DONE} Your current text could not be saved first, and restoring would replace it.` };
      const sentToken = save.token;
      let restored;
      try {
        ({ article: restored } = await call(articleApi(id, 'restore'), { method: 'POST', body: { versionId, expectedUpdatedAt: sentToken, keepCurrent: true } }));
      } catch (err) {
        if (err.status === 409 && err.code === 'conflict') { enterConflict(); return { ok: false, message: `${RESTORE_NOT_DONE} ${LOCKED_RESTORE}` }; }
        if (err.status === 404) return { ok: false, message: 'That version is no longer available. Older versions are removed after the last 30.' };
        if (err.status !== 0) return { ok: false, message: `${RESTORE_NOT_DONE} ${errorMessage(err)}` };
        // The answer was lost, but the restore may have landed. Ask the server: it holds exactly that version under a new token, or not.
        let server = null;
        try { ({ article: server } = await call(articleApi(id))); } catch { /* still offline */ }
        if (restoredMatches(server, versionDoc, sentToken)) restored = server;
        else if (server && server.updated_at !== sentToken) { enterConflict(); return { ok: false, message: `${RESTORE_NOT_DONE} ${LOCKED_RESTORE}` }; }
        else return { ok: false, message: server ? `${RESTORE_NOT_DONE} The connection dropped; try again.` : 'The connection dropped, so it is not known whether the version was restored. Reload the article to check.' };
      }
      if (!ctx.alive()) return { ok: true };
      handoff = { id, article: restored };
      clearTimeout(timer);
      ctx.reload();   // rebuilds the editor from the restored article
      return { ok: true };
    })
  });
  ctx.onLeave(() => historyView.close());

  // ---- leaving
  const unsaved = () => save.dirty || save.saving;
  const onBeforeUnload = (e) => { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onBeforeUnload);
  ctx.setLeaveGuard(() => !unsaved() || window.confirm('This article has unsaved changes. Leave without saving?'));
  ctx.setHoldsWork(unsaved);
  ctx.onLeave(() => {
    clearTimeout(timer);
    clearTimeout(panelTimer);
    window.removeEventListener('beforeunload', onBeforeUnload);
    dialog?.remove();
    editor.destroy();
  });

  // ---- layout
  mount(main,
    h('div', { class: 'pagehead editor-head' },
      h('div', null, h('p', { class: 'crumb' }, h('a', { href: '#/' }, 'Articles')), h('h1', { tabindex: '-1' }, 'Edit article')),
      h('div', { class: 'editor-head__actions' }, h('div', { class: 'savestate' }, status, reloadBtn), historyBtn, previewBtn, saveBtn)),
    conflictBox,
    h('div', { class: 'editor-grid', onkeydown: (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(); }
    } },
    h('div', { class: 'editor-main' },
      fields.main,
      h('div', { class: 'field' },
        h('p', { class: 'label', id: 'body-label' }, 'Article body'),
        h('div', { class: 'editor' }, toolbar.element, surface))),
    h('aside', { class: 'editor-side', 'aria-label': 'Publishing and details' },
      h('section', { class: 'panel stack-sm', 'aria-labelledby': 'pub-h' },
        h('div', { class: 'panel__head' }, h('h2', { id: 'pub-h' }, 'Publish'), chip),
        liveLine,
        changesLine,
        checks,
        h('div', { class: 'actions' }, publishBtn, unpublishBtn),
        unpublishBox,
        scheduleBox,
        dueNote,
        pubStatus),
      h('section', { class: 'panel stack-sm', 'aria-labelledby': 'det-h' },
        h('h2', { id: 'det-h' }, 'Details'),
        fields.side,
        fields.cover),
      seo.element)));

  refreshPanel();
  if (handed) { pubStatus.show('Restored. Publish to make it live.', 'ok'); main.querySelector('h1')?.focus(); }

  // Author choices: everyone on the editors list plus Hobia. A failure keeps the current value only.
  call('/api/admin/editors').then(({ editors }) => { if (ctx.alive()) fields.setAuthors(editors); }).catch(() => {});
}
