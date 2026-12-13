'use strict';

// Her five sizes exist in two places, because they are read on both sides: the tray and the ring's
// numbers come from src/main/sizes.js, the overlay's behaviour from src/renderer/js/presence.js.
// This test is the guard: one list, the same five ids and scales, in the same order.
//   npm run test:sizes

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const mainSizes = require('../src/main/sizes.js');
const load = (file) => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', file)).href);

test('the five sizes are the same list on both sides', async () => {
  const { SIZES } = await load('presence.js');
  assert.deepEqual(mainSizes.SIZES.map(({ id, scale }) => [id, scale]), SIZES.map(({ id, scale }) => [id, scale]));
  assert.deepEqual(mainSizes.SIZES.map(({ id }) => id), ['tiny', 'small', 'medium', 'large', 'giant']);
});

test('a scale from an older settings file lands on the closest size', () => {
  assert.equal(mainSizes.sizeFor(0.6), 'medium');
  assert.equal(mainSizes.sizeFor(0.95), 'giant');
  assert.equal(mainSizes.sizeFor(0.7), 'medium');
  assert.equal(mainSizes.sizeFor(0.42), 'small');
  assert.equal(mainSizes.sizeFor(null), 'medium');
  assert.equal(mainSizes.scaleFor('giant'), 1);
  assert.equal(mainSizes.scaleFor('nope'), null);
});
