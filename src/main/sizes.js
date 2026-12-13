'use strict';

// Her five sizes, from Tiny to Giant (her menu › Appearance › Size, the ring's More tab, and the
// tray). One list for the parts that run here; the overlay has the same five in
// src/renderer/js/presence.js, and tests/sizes.test.js keeps the two in step.
//
// `scale` is her sprite scale (0.6 ≈ 250 px tall), so an old settings file with any scale still
// lands on one of the five.

const SIZES = Object.freeze([
  Object.freeze({ id: 'tiny', scale: 0.35 }),
  Object.freeze({ id: 'small', scale: 0.45 }),
  Object.freeze({ id: 'medium', scale: 0.6 }),
  Object.freeze({ id: 'large', scale: 0.8 }),
  Object.freeze({ id: 'giant', scale: 1 }),
]);

// Which of the five a configured scale is (a missing or strange one: medium).
function sizeFor(scale) {
  const s = scale === null || scale === undefined || scale === '' ? NaN : Number(scale);
  if (!Number.isFinite(s)) return 'medium';
  let best = SIZES[2];
  for (const size of SIZES) if (Math.abs(size.scale - s) < Math.abs(best.scale - s)) best = size;
  return best.id;
}

function scaleFor(id) {
  const size = SIZES.find((entry) => entry.id === id);
  return size ? size.scale : null;
}

module.exports = { SIZES, sizeFor, scaleFor };
