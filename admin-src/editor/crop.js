/*
 * The cover photo dialog: shows the chosen photo in a fixed 1200 x 630 frame, centred to start. The writer drags
 * it (or uses the arrow keys, or "Reset to centre") to choose what is in view, then "Use this photo" crops it to
 * exactly 1200 x 630, saves it as WebP and uploads it. Resolves with { key, width, height }, or null if cancelled.
 */
import { h } from '../lib/dom.js';
import { errorMessage } from '../lib/errors.js';
import { COVER_SIZE, coverGeometry, centerOffset, moveOffset } from '../lib/imagemath.js';
import { loadSource, drawCover, processImageWithSize, ImageError } from './images.js';
import { openModal } from './dialog.js';

const STEP = 20;

export function openCropDialog(file, { upload, returnFocus, closeHook }) {
  return new Promise((resolve) => {
    let result = null;
    let modal = null;
    let source = null;
    let busy = false;

    const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' }, 'Loading the photo.');
    const warn = h('p', { class: 'hint status--warn', hidden: true }, 'This photo is small; a larger one will look sharper.');
    const frame = h('canvas', {
      class: 'crop__frame', width: String(COVER_SIZE.w), height: String(COVER_SIZE.h), tabindex: '0', role: 'application', 'aria-describedby': 'crop-keys',
      'aria-label': 'Cover photo position. Drag the photo, or use the arrow keys, to choose what shows.'
    });
    const useBtn = h('button', { class: 'btn btn--green', type: 'button', disabled: true }, 'Use this photo');
    const resetBtn = h('button', { class: 'btn btn--ghost', type: 'button', disabled: true }, 'Reset to centre');
    const cancelBtn = h('button', { class: 'btn btn--ghost', type: 'button' }, 'Cancel');

    let geo = null;
    let offset = { x: 0, y: 0 };
    const paint = () => drawCover(source, offset, frame);
    const move = (dx, dy) => {
      offset = moveOffset(offset, dx, dy, geo, COVER_SIZE.w, COVER_SIZE.h);
      paint();
      const c = centerOffset(geo);
      status.textContent = `Photo moved ${Math.round(offset.x - c.x)} across, ${Math.round(offset.y - c.y)} down from the centre.`;
    };

    // Dragging: pointer movement in screen pixels is scaled up to frame pixels.
    let drag = null;
    frame.addEventListener('pointerdown', (e) => {
      if (!source) return;
      drag = { x: e.clientX, y: e.clientY };
      frame.setPointerCapture(e.pointerId);
      frame.focus();
    });
    frame.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const k = COVER_SIZE.w / frame.getBoundingClientRect().width;
      move((e.clientX - drag.x) * k, (e.clientY - drag.y) * k);
      drag = { x: e.clientX, y: e.clientY };
    });
    const endDrag = () => { drag = null; };
    frame.addEventListener('pointerup', endDrag);
    frame.addEventListener('pointercancel', endDrag);
    frame.addEventListener('keydown', (e) => {
      if (!source) return;
      const step = e.shiftKey ? STEP * 4 : STEP;
      const d = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (!d) return;
      e.preventDefault();
      move(...d);
    });
    resetBtn.addEventListener('click', () => { offset = centerOffset(geo); paint(); frame.focus(); });

    const finish = (value) => { result = value; modal.close(); };
    cancelBtn.addEventListener('click', () => finish(null));

    useBtn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      useBtn.disabled = resetBtn.disabled = true;
      status.className = 'status';
      status.textContent = 'Preparing and uploading the photo.';
      try {
        const { blob, width, height } = await processImageWithSize(file, { cropTo: COVER_SIZE, offset, source });
        const res = await upload(blob);
        if (modal.closed) return;
        finish({ key: res.key, width, height });
      } catch (err) {
        if (modal.closed) return;
        busy = false;
        useBtn.disabled = resetBtn.disabled = false;
        status.className = 'status status--err';
        status.textContent = err instanceof ImageError ? err.message : errorMessage(err);
        useBtn.focus();
      }
    });

    const content = h('div', { class: 'stack-sm' },
      h('p', { class: 'hint' }, 'Drag the photo to choose what shows. The frame is the shape the cover is shown in.'),
      h('div', { class: 'crop' }, frame),
      warn, status,
      h('div', { class: 'actions' }, useBtn, resetBtn, cancelBtn));

    const hint = h('p', { id: 'crop-keys', class: 'hint' }, 'Arrow keys move the photo. Hold Shift to move faster.');
    content.append(hint);
    modal = openModal({ title: 'Position the cover photo', content, wide: true, returnFocus, onClose: () => resolve(result) });
    closeHook?.(() => finish(null));

    loadSource(file).then((s) => {
      if (modal.closed) return;
      source = s;
      geo = coverGeometry(s.width, s.height);
      offset = centerOffset(geo);
      paint();
      warn.hidden = !geo.upscaled;
      status.textContent = '';
      useBtn.disabled = resetBtn.disabled = false;
      frame.focus();
    }, (err) => {
      if (modal.closed) return;
      status.className = 'status status--err';
      status.textContent = err instanceof ImageError ? err.message : 'That photo could not be opened.';
    });
  });
}
