'use strict';

const zone = document.getElementById('zone');
const hint = document.getElementById('hint');
const DEFAULT_HINT = hint.textContent;
const MIN_SIZE = 16;
let start = null;

function draw(a, b) {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  zone.style.left = `${left}px`;
  zone.style.top = `${top}px`;
  zone.style.width = `${Math.abs(b.x - a.x)}px`;
  zone.style.height = `${Math.abs(b.y - a.y)}px`;
}

window.addEventListener('mousedown', (event) => {
  if (event.button !== 0) return;
  start = { x: event.clientX, y: event.clientY };
  zone.hidden = false;
  draw(start, start);
});

window.addEventListener('mousemove', (event) => {
  if (start) draw(start, { x: event.clientX, y: event.clientY });
});

window.addEventListener('mouseup', async (event) => {
  if (!start || event.button !== 0) return;
  const from = start;
  start = null;
  const width = Math.abs(event.clientX - from.x);
  const height = Math.abs(event.clientY - from.y);
  if (width < MIN_SIZE || height < MIN_SIZE) {
    zone.hidden = true;
    hint.textContent = `Zone trop petite : au moins ${MIN_SIZE} pixels.`;
    return;
  }
  const result = await window.zonePicker.pick({
    x1: from.x, y1: from.y, x2: event.clientX, y2: event.clientY,
  });
  if (!result?.ok) {
    zone.hidden = true;
    hint.textContent = result?.error || DEFAULT_HINT;
  }
});

window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  window.zonePicker.cancel();
});
