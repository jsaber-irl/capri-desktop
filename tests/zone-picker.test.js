'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeRect, MIN_SIZE } = require('../src/main/zone-picker');

const bounds = { x: 0, y: 0, width: 1440, height: 900 };

test('a drag becomes a display rectangle, whichever corner it started from', () => {
  assert.deepEqual(normalizeRect({ x1: 900, y1: 500, x2: 100, y2: 200 }, bounds), {
    x: 100, y: 200, width: 800, height: 300,
  });
  assert.deepEqual(normalizeRect({ x1: 100, y1: 200, x2: 900, y2: 500 }, bounds), {
    x: 100, y: 200, width: 800, height: 300,
  });
  assert.deepEqual(normalizeRect({ x1: 100, y1: 200, x2: 900, y2: 500 }, { x: -1920, y: 0, width: 1920, height: 1080 }), {
    x: -1820, y: 200, width: 800, height: 300,
  });
});

test('a tiny or malformed drag is refused rather than creating a click-through hole', () => {
  assert.equal(normalizeRect({ x1: 10, y1: 10, x2: 10 + MIN_SIZE - 1, y2: 100 }, bounds), null);
  assert.equal(normalizeRect({ x1: 10, y1: 10, x2: 100, y2: 10 + MIN_SIZE - 1 }, bounds), null);
  assert.equal(normalizeRect({ x1: 'a', y1: 0, x2: 100, y2: 100 }, bounds), null);
  assert.equal(normalizeRect(null, bounds), null);
});

test('a drag running past the screen edge stays inside the display', () => {
  assert.deepEqual(normalizeRect({ x1: 1400, y1: 860, x2: 1600, y2: 1000 }, bounds), {
    x: 1400, y: 860, width: 40, height: 40,
  });
  assert.deepEqual(normalizeRect({ x1: -50, y1: -50, x2: 100, y2: 100 }, bounds), {
    x: 0, y: 0, width: 150, height: 150,
  });
});
