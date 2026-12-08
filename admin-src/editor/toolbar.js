/*
 * Formatting toolbar for the body editor. Real buttons in a role="toolbar" with a roving tabindex
 * (Tab reaches the toolbar once; arrow keys, Home and End move between buttons). Toggle buttons carry
 * aria-pressed. The link button opens a small inline form; the address goes through normalizeLink.
 */
import { h } from '../lib/dom.js';
import { normalizeLink } from '../lib/links.js';
import { rovingIndex } from '../lib/roving.js';
import { errorMessage } from '../lib/errors.js';
import { isAcceptedType, mediaPath, TYPE_MESSAGE } from '../lib/imagemath.js';
import { processImageWithSize, ImageError } from './images.js';
import { openModal, LOCKED_MESSAGE } from './dialog.js';

const ITEMS = [
  { id: 'h2', text: 'H2', label: 'Heading 2', run: (c) => c.toggleHeading({ level: 2 }), active: (e) => e.isActive('heading', { level: 2 }) },
  { id: 'h3', text: 'H3', label: 'Heading 3', run: (c) => c.toggleHeading({ level: 3 }), active: (e) => e.isActive('heading', { level: 3 }) },
  { id: 'bold', text: 'B', label: 'Bold', keys: 'Ctrl+B', run: (c) => c.toggleBold(), active: (e) => e.isActive('bold') },
  { id: 'italic', text: 'I', label: 'Italic', keys: 'Ctrl+I', run: (c) => c.toggleItalic(), active: (e) => e.isActive('italic') },
  { id: 'ul', text: 'List', label: 'Bulleted list', run: (c) => c.toggleBulletList(), active: (e) => e.isActive('bulletList') },
  { id: 'ol', text: '1. List', label: 'Numbered list', run: (c) => c.toggleOrderedList(), active: (e) => e.isActive('orderedList') },
  { id: 'quote', text: 'Quote', label: 'Quote', run: (c) => c.toggleBlockquote(), active: (e) => e.isActive('blockquote') },
  { id: 'link', text: 'Link', label: 'Link', keys: 'Ctrl+K', active: (e) => e.isActive('link') },
  { id: 'hr', text: 'Divider', label: 'Divider', run: (c) => c.setHorizontalRule() },
  { id: 'image', text: 'Image', label: 'Image' }
];

export function createToolbar({ getEditor, surfaceId, upload }) {
  const buttons = [];
  let focusIndex = 0;

  const linkInput = h('input', { id: 'link-url', type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'link-help' });
  const linkError = h('p', { id: 'link-help', class: 'hint', 'aria-live': 'polite' }, 'A web address (https://...), an email (mailto:...) or a path on this site (/insights/...).');
  const removeBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => { getEditor().chain().focus().extendMarkRange('link').unsetLink().run(); closeLink(true); } }, 'Remove link');
  const linkForm = h('div', { class: 'linkform', hidden: true, role: 'group', 'aria-label': 'Link' },
    h('div', { class: 'field' }, h('label', { for: 'link-url' }, 'Link address'), linkInput, linkError),
    h('div', { class: 'actions' },
      h('button', { class: 'btn btn--green btn--sm', type: 'button', onclick: applyLink }, 'Apply'),
      removeBtn,
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => closeLink(true) }, 'Cancel')));
  linkInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applyLink(); }
    if (e.key === 'Escape') { e.preventDefault(); closeLink(true); }
  });

  function openLink() {
    const ed = getEditor();
    const href = ed.getAttributes('link').href || '';
    linkInput.value = href;
    linkError.textContent = 'A web address (https://...), an email (mailto:...) or a path on this site (/insights/...).';
    linkError.className = 'hint';
    removeBtn.hidden = !href;
    linkForm.hidden = false;
    linkInput.focus();
    linkInput.select();
  }

  function closeLink(refocus) {
    linkForm.hidden = true;
    if (refocus) getEditor().view.focus();   // synchronous: Tiptap's focus() waits for a frame
  }

  function applyLink() {
    const href = normalizeLink(linkInput.value);
    if (!href) {
      linkError.textContent = 'That address cannot be used. Use https://..., mailto:... or a path starting with /.';
      linkError.className = 'hint status--err';
      linkInput.focus();
      return;
    }
    const ed = getEditor();
    const { empty } = ed.state.selection;
    if (empty && !ed.isActive('link')) {
      ed.chain().focus().insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
    } else {
      ed.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
    closeLink(false);
    ed.view.focus();
  }

  /* Insert a picture: choose a photo, describe it (required), add a caption (optional). Nothing is inserted until the upload succeeds. */
  let closeImage = null;
  function openImageDialog() {
    const ed = getEditor();
    const file = h('input', { id: 'img-file', type: 'file', accept: 'image/jpeg,image/png,image/webp', 'aria-describedby': 'img-file-help' });
    const alt = h('input', { id: 'img-alt', type: 'text', maxlength: '300', autocomplete: 'off', required: true, 'aria-describedby': 'img-alt-help' });
    const caption = h('input', { id: 'img-caption', type: 'text', maxlength: '300', autocomplete: 'off' });
    const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const insert = h('button', { class: 'btn btn--green', type: 'button' }, 'Insert picture');
    const cancel = h('button', { class: 'btn btn--ghost', type: 'button' }, 'Cancel');
    const fail = (msg, focus) => { status.className = 'status status--err'; status.textContent = msg; focus?.focus(); };
    let modal = null;
    let busy = false;

    cancel.addEventListener('click', () => modal.close());
    closeImage = () => modal?.close();
    for (const input of [alt, caption]) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); insert.click(); } });
    insert.addEventListener('click', async () => {
      if (busy) return;
      const photo = file.files[0];
      if (!photo) return fail('Choose a photo first.', file);
      if (!isAcceptedType(photo.type)) return fail(TYPE_MESSAGE, file);
      if (!alt.value.trim()) return fail('Describe the picture for people who cannot see it.', alt);
      busy = true;
      insert.disabled = true;
      status.className = 'status';
      status.textContent = 'Preparing and uploading the photo.';
      try {
        const { blob, width, height } = await processImageWithSize(photo);
        const res = await upload(blob);
        if (modal.closed) return;
        if (!ed.isEditable) { busy = false; insert.disabled = false; fail(LOCKED_MESSAGE); return; }
        const src = mediaPath(res.key, width, height);
        const title = caption.value.trim();
        modal.close();
        ed.chain().focus().setImage({ src, alt: alt.value.trim(), title: title || null }).run();
      } catch (err) {
        if (modal.closed) return;
        busy = false;
        insert.disabled = false;
        fail(err instanceof ImageError ? err.message : errorMessage(err), insert);
      }
    });
    const field = (control, label, id, help) => h('div', { class: 'field' }, h('label', { for: id }, label), control, help);

    modal = openModal({
      title: 'Insert a picture',
      returnFocus: { focus: () => ed.view.focus() },
      content: h('div', { class: 'stack-sm' },
        field(file, 'Photo', 'img-file', h('p', { id: 'img-file-help', class: 'hint' }, 'JPEG, PNG or WebP, up to 5 MB. Large photos are shrunk for you.')),
        field(alt, 'Description (required)', 'img-alt', h('p', { id: 'img-alt-help', class: 'hint' }, 'Say what the picture shows, for people who cannot see it.')),
        field(caption, 'Caption (optional)', 'img-caption'),
        status,
        h('div', { class: 'actions' }, insert, cancel))
    });
    file.focus();
  }

  function press(item) {
    if (item.soon) return;
    if (item.id === 'link') { openLink(); return; }
    if (item.id === 'image') { openImageDialog(); return; }
    item.run(getEditor().chain().focus()).run();
  }

  for (const [i, item] of ITEMS.entries()) {
    const b = h('button', {
      type: 'button', class: `tb tb--${item.id}`, tabindex: i === 0 ? '0' : '-1', 'aria-label': item.label,
      title: item.soon ? 'Coming soon' : item.keys ? `${item.label} (${item.keys})` : item.label,
      'aria-pressed': item.active ? 'false' : null, 'aria-disabled': item.soon ? 'true' : null, 'aria-controls': surfaceId,
      // A mouse press must not move focus out of the body, or the selection and stored marks are lost.
      onmousedown: (e) => e.preventDefault(),
      onclick: () => press(item),
      onfocus: () => setFocusIndex(i)
    }, item.text);
    buttons.push(b);
  }

  function setFocusIndex(i) {
    focusIndex = i;
    buttons.forEach((b, j) => b.setAttribute('tabindex', j === i ? '0' : '-1'));
  }

  const bar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Formatting', 'aria-controls': surfaceId, onkeydown: (e) => {
    const next = rovingIndex(focusIndex, e.key, buttons.length);
    if (next == null) return;
    e.preventDefault();
    setFocusIndex(next);
    buttons[next].focus();
  } }, buttons);

  /** Refreshes aria-pressed from the editor state. */
  function update(ed) {
    ITEMS.forEach((item, i) => { if (item.active) buttons[i].setAttribute('aria-pressed', String(Boolean(item.active(ed)))); });
  }

  /** Ctrl/Cmd+K in the body opens the link form. */
  function onEditorKey(e) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openLink(); }
  }

  function setDisabled(flag) {
    buttons.forEach((b) => { b.disabled = flag; });
    if (flag) { linkForm.hidden = true; closeImage?.(); }
  }

  return { element: h('div', { class: 'toolbar-wrap' }, bar, linkForm), update, onEditorKey, setDisabled };
}
