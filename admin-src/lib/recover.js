/* Helpers for keeping an editor's work safe when a save goes wrong. */

/** JSON with object keys sorted, so two docs compare equal whatever order their keys came in. */
export function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/**
 * A save whose answer was lost (network error). Given what we sent, the token we sent it with, and the
 * article as the server has it now: 'saved' (our write landed; adopt its token), 'unsaved' (nothing landed;
 * keep the changes and retry later) or 'conflict' (someone else's write is there).
 */
export function reconcileLostSave({ sent, sentToken, server }) {
  if (!server) return { kind: 'unsaved' };
  if (server.slug === sent.slug && stableJson(server.working) === stableJson(sent.doc)) return { kind: 'saved', token: server.updated_at };
  if (server.updated_at === sentToken) return { kind: 'unsaved' };
  return { kind: 'conflict' };
}

/** The editor's unsaved version as plain text, for copying out before a reload. */
export function unsavedText(doc, slug) {
  const lines = [
    `Title: ${doc.title}`,
    `Summary: ${doc.description}`,
    `Address: /insights/${slug}/`,
    `Author: ${doc.author}`,
    `Publish date: ${doc.date}`,
    `Topics: ${(doc.tags || []).join(', ')}`,
    `Canonical address: ${doc.canonical || 'none'}`,
    `Hidden from search engines: ${doc.noindex ? 'yes' : 'no'}`,
    'In short:',
    ...(doc.takeaways || []).map((t) => `- ${t}`),
    '',
    'Article body (Markdown):',
    '',
    doc.body
  ];
  return `${lines.join('\n')}\n`;
}
