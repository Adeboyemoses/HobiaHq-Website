/* Pure helpers for the History drawer: plain-word labels, local-time rows, and the lost-answer check. */
import { formatScheduled } from './time.js';
import { stableJson } from './recover.js';

/* The kind values the server stores: 'manual' (Save), 'publish' (Publish or Schedule), 'import' (the migration). */
const KIND_LABELS = { manual: 'Saved', publish: 'Published', import: 'Imported' };
export const kindLabel = (kind) => KIND_LABELS[kind] || 'Version';

/** Rows for the list, in the order given (the server sends newest first). `when` is in the editor's time zone. */
export function versionRows(versions, timeZone, now = Date.now()) {
  return (Array.isArray(versions) ? versions : []).map((v) => ({
    id: v.id,
    label: kindLabel(v.kind),
    when: typeof v.created_at === 'number' && Number.isFinite(v.created_at) ? formatScheduled(v.created_at, timeZone, now) : '',
    who: v.created_by || 'unknown'
  }));
}

/**
 * A restore whose answer was lost: did it land? Only when the server's token moved on from the one we sent AND its
 * working copy is exactly the version's doc. Anything else is "not restored" or "someone else changed it".
 */
export function restoredMatches(server, versionDoc, sentToken) {
  return Boolean(server) && server.updated_at !== sentToken && stableJson(server.working) === stableJson(versionDoc);
}
