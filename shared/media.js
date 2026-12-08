/* Image storage: magic-byte validation, content-addressed keys, R2 + `media` row. Workers-safe. */
export const MAX_BYTES = 5 * 1024 * 1024;
export const KEY_RE = /^[a-f0-9]{64}\.(webp|jpe?g|png)$/;

const TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

export class MediaError extends Error {
  constructor(code) {
    super(code);
    this.name = 'MediaError';
    this.code = code;
  }
}

export function detectType(u8) {
  const at = (i, bytes) => bytes.every((b, j) => u8[i + j] === b);
  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (u8.length >= 16 && at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) {
    const chunk = String.fromCharCode(u8[12], u8[13], u8[14], u8[15]);
    if (chunk === 'VP8 ' || chunk === 'VP8L' || chunk === 'VP8X') return 'image/webp';
  }
  return null;
}

async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function storeImage(env, editor, bytes, claimedType) {
  const size = bytes.byteLength;
  if (size === 0) throw new MediaError('empty');
  if (size > MAX_BYTES) throw new MediaError('too_large');
  const type = detectType(new Uint8Array(bytes));
  if (!type) throw new MediaError('bad_type');
  let claimed = String(claimedType || '').split(';')[0].trim().toLowerCase();
  if (claimed === 'image/jpg') claimed = 'image/jpeg';
  if (claimed !== type) throw new MediaError(TYPES[claimed] ? 'type_mismatch' : 'bad_type');

  const key = `${await sha256Hex(bytes)}.${TYPES[type]}`;
  // Object first, row second: a row never points at a missing object. The contentType on the object is what
  // /media/<key> serves (it never reads D1); the row is bookkeeping only.
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: type } });
  await env.DB.prepare('INSERT OR IGNORE INTO media (key, type, size, created_at, created_by) VALUES (?, ?, ?, ?, ?)')
    .bind(key, type, size, Date.now(), editor.email).run();
  return { key, url: `/media/${key}` };
}
