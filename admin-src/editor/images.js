/*
 * Turns a chosen photo into the file that gets uploaded: checked for type, decoded, scaled down to at most
 * 2000 px wide (never up), optionally cropped to the cover frame, and saved as WebP at 0.85 (JPEG when the
 * browser cannot write WebP). The sums live in lib/imagemath.js; this file only touches the canvas.
 */
import { COVER_SIZE, MAX_BYTES, TYPE_MESSAGE, isAcceptedType, downscaleSize, coverGeometry, centerOffset, clampOffset } from '../lib/imagemath.js';

export class ImageError extends Error {}

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const toBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/** Decodes the file and scales it down. Returns { canvas, width, height }. */
export async function loadSource(file) {
  if (!file || !isAcceptedType(file.type)) throw new ImageError(TYPE_MESSAGE);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageError('That file could not be read as a photo. Please choose a different JPEG, PNG or WebP photo.');
  }
  try {
    const { width, height } = downscaleSize(bitmap.width, bitmap.height);
    const canvas = canvasOf(width, height);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    return { canvas, width, height };
  } finally {
    bitmap.close?.();
  }
}

/** WebP at 0.85, else JPEG at 0.85; if too big, once more at 0.7; if still too big, a plain message. */
async function encode(canvas) {
  let type = 'image/webp';
  let blob = await toBlob(canvas, type, 0.85);
  if (!blob || blob.type !== 'image/webp') {
    type = 'image/jpeg';
    const flat = canvasOf(canvas.width, canvas.height);   // JPEG has no transparency: put the photo on white
    const ctx = flat.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, flat.width, flat.height);
    ctx.drawImage(canvas, 0, 0);
    canvas = flat;
    blob = await toBlob(canvas, type, 0.85);
  }
  if (blob && blob.size > MAX_BYTES) blob = await toBlob(canvas, type, 0.7);
  if (!blob) throw new ImageError('That photo could not be prepared. Please try a different one.');
  if (blob.size > MAX_BYTES) throw new ImageError('That photo is too large even after shrinking it. Please choose a smaller one.');
  return blob;
}

/** The cover frame as drawn from a loaded source: offset is the photo's top-left corner in frame pixels. */
export function drawCover(source, offset, canvas, frame = COVER_SIZE) {
  const g = coverGeometry(source.width, source.height, frame.w, frame.h);
  const o = offset ? clampOffset(offset, g, frame.w, frame.h) : centerOffset(g, frame.w, frame.h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, frame.w, frame.h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source.canvas, o.x, o.y, g.dw, g.dh);
}

/** Like processImage, but also says how big the result is. `source` skips decoding a file already loaded. */
export async function processImageWithSize(file, { cropTo, offset, source } = {}) {
  const src = source || await loadSource(file);
  let canvas = src.canvas;
  if (cropTo) {
    canvas = canvasOf(cropTo.w, cropTo.h);
    drawCover(src, offset, canvas, cropTo);
  }
  const blob = await encode(canvas);
  return { blob, width: canvas.width, height: canvas.height };
}

export async function processImage(file, opts = {}) {
  return (await processImageWithSize(file, opts)).blob;
}
