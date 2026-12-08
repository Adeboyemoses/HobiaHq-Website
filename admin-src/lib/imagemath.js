/*
 * Pure maths and rules for images (no DOM, so node can test them): which files are accepted, how far a photo
 * is scaled down, where a cover crop sits inside its 1200x630 frame, and the /media URL an image is stored under.
 */
export const MAX_WIDTH = 2000;
export const MAX_BYTES = 5 * 1024 * 1024;
export const COVER_SIZE = { w: 1200, h: 630 };
export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const TYPE_MESSAGE = 'Please choose a JPEG, PNG or WebP photo.';
export const MEDIA_KEY_RE = /^[a-f0-9]{64}\.(webp|jpe?g|png)$/;

export const isAcceptedType = (type) => ACCEPTED_TYPES.includes(String(type ?? '').toLowerCase());

/** Width is capped at max; the height follows. A smaller photo is never scaled up. */
export function downscaleSize(width, height, max = MAX_WIDTH) {
  if (width <= max) return { width, height };
  return { width: max, height: Math.max(1, Math.round((height * max) / width)) };
}

/**
 * The smallest size at which the photo still covers the whole frame. `upscaled` is true when that means
 * enlarging the photo (it is smaller than the frame), which makes it look soft.
 */
export function coverGeometry(srcW, srcH, frameW = COVER_SIZE.w, frameH = COVER_SIZE.h) {
  const scale = Math.max(frameW / srcW, frameH / srcH);
  return { scale, dw: srcW * scale, dh: srcH * scale, upscaled: scale > 1 };
}

/** Where the scaled photo's top-left corner sits in the frame (<= 0 on each axis), centred. */
export const centerOffset = (g, frameW = COVER_SIZE.w, frameH = COVER_SIZE.h) => ({ x: (frameW - g.dw) / 2, y: (frameH - g.dh) / 2 });

/** Keeps the photo covering the frame: no empty strip may show at any edge. */
export function clampOffset(o, g, frameW = COVER_SIZE.w, frameH = COVER_SIZE.h) {
  const clamp = (v, lo) => Math.min(0, Math.max(lo, v));
  return { x: clamp(o.x, frameW - g.dw), y: clamp(o.y, frameH - g.dh) };
}

export const moveOffset = (o, dx, dy, g, frameW, frameH) => clampOffset({ x: o.x + dx, y: o.y + dy }, g, frameW, frameH);

const isDim = (n) => Number.isInteger(n) && n > 0 && n <= 10000;

/** The address an uploaded image is inserted under: /media/<key>?w=<n>&h=<n>. */
export function mediaPath(key, width, height) {
  if (!MEDIA_KEY_RE.test(String(key))) throw new Error('invalid media key');
  if (!isDim(width) || !isDim(height)) throw new Error('invalid image size');
  return `/media/${key}?w=${width}&h=${height}`;
}

/** The cover as stored in the article (null with no photo). A blank description is kept as '': publishing is blocked until it is filled in. */
export function coverValue(pending, alt) {
  if (!pending || !MEDIA_KEY_RE.test(String(pending.key)) || !isDim(pending.width) || !isDim(pending.height)) return null;
  return { key: pending.key, alt: String(alt ?? '').trim(), width: pending.width, height: pending.height };
}
