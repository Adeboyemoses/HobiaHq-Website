/*
 * Save state for the editor, as a pure reducer. The view runs the timers and requests;
 * this only records what happened. Events:
 *   edit             the form or body changed
 *   start            a PUT went out
 *   ok {token, at}   the PUT succeeded; token is the new updated_at
 *   fail {message}   the PUT failed (400, network); no auto retry until the next edit
 *   conflict         409: someone else saved; nothing more is saved
 *   token {token}    publish or unpublish changed updated_at
 *   clean            the content is back to what was last saved
 */
export const CONFLICT_TEXT = 'Someone else changed this article. Reload to see their version.';

export const initialSave = (token) => ({ token, dirty: false, saving: false, edits: 0, savingEdits: 0, savedAt: null, error: null, retry: true, conflict: false });

export function reduceSave(s, e) {
  switch (e.type) {
    case 'edit': return { ...s, dirty: true, edits: s.edits + 1, error: null, retry: true };
    case 'start': return { ...s, saving: true, savingEdits: s.edits, error: null };
    case 'ok':
      if (s.conflict) return { ...s, saving: false };
      return { ...s, saving: false, token: e.token, savedAt: e.at, dirty: s.edits !== s.savingEdits };
    case 'fail': return { ...s, saving: false, error: e.message, retry: false };
    case 'conflict': return { ...s, saving: false, conflict: true };
    case 'clean': return s.saving ? s : { ...s, dirty: false, error: null };
    case 'token': return s.conflict ? s : { ...s, token: e.token };
    default: return s;
  }
}

const hhmm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** { text, tone } for the status line. */
export function saveStatus(s, fmt = hhmm) {
  if (s.conflict) return { text: CONFLICT_TEXT, tone: 'err' };
  if (s.saving) return { text: 'Saving...', tone: '' };
  if (s.error) return { text: `Could not save: ${s.error}`, tone: 'err' };
  if (s.dirty) return { text: 'Unsaved changes', tone: '' };
  if (s.savedAt != null) return { text: `Saved ${fmt(s.savedAt)}`, tone: 'ok' };
  return { text: '', tone: '' };
}
