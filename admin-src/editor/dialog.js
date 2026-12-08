/*
 * A modal dialog for the editor: the native <dialog> (focus stays inside, the page behind is inert, Escape closes),
 * labelled by its heading, with focus returned to whatever opened it. close() is safe to call twice.
 */
import { h } from '../lib/dom.js';

let counter = 0;
export const LOCKED_MESSAGE = 'This article is locked because someone else saved it. Close this and copy your changes.';

export function openModal({ title, content, wide = false, returnFocus = null, onClose = null }) {
  const id = `modal-${++counter}`;
  const dlg = h('dialog', { class: `modal${wide ? ' modal--wide' : ''}`, 'aria-labelledby': `${id}-h` },
    h('div', { class: 'modal__body' }, h('h2', { id: `${id}-h` }, title), content));
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    dlg.remove();
    onClose?.();
    returnFocus?.focus();
  };
  dlg.addEventListener('close', finish);
  document.body.append(dlg);
  dlg.showModal();
  return { dialog: dlg, close: () => { if (dlg.open) dlg.close(); else finish(); }, get closed() { return done; } };
}
