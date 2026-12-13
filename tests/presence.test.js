'use strict';

// Her presence: the five sizes, riding the pointer, wandering between your windows, and the Quiet
// switch with her go-to-sleep order, in her three languages.
//   npm run test:presence

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', 'presence.js')).href);

const VIEW = { width: 800, height: 600 };
const SIZE = { width: 300, height: 450 };

test('the five sizes go from Tiny to Giant', async () => {
  const { SIZES } = await load();
  assert.deepEqual(SIZES.map((s) => s.id), ['tiny', 'small', 'medium', 'large', 'giant']);
  assert.deepEqual(SIZES.map((s) => s.scale), [0.35, 0.45, 0.6, 0.8, 1]);
  assert.deepEqual(SIZES.map((s) => s.glyph), ['T', 'S', 'M', 'L', 'G']);
  assert.ok(Object.isFrozen(SIZES));
});

test('a configured scale lands on one of the five, and an id gives its scale back', async () => {
  const { SIZES, sizeFor, scaleFor } = await load();
  for (const size of SIZES) assert.equal(sizeFor(size.scale), size.id);
  assert.equal(sizeFor(0.3), 'tiny');
  assert.equal(sizeFor(0.5), 'small');    // closest to 0.45
  assert.equal(sizeFor(0.95), 'giant');   // closest to 1
  assert.equal(sizeFor(undefined), 'medium');
  assert.equal(sizeFor('big'), 'medium');
  assert.equal(sizeFor(0.6), 'medium');
  assert.equal(scaleFor('giant'), 1);
  assert.equal(scaleFor('nope'), null);
});

test('riding the pointer keeps her whole sprite on the screen, beside the pointer', async () => {
  const { ridePoint } = await load();
  const corners = [{ x: 0, y: 0 }, { x: 800, y: 0 }, { x: 0, y: 600 }, { x: 800, y: 600 }, { x: 400, y: 300 }];
  for (const point of corners) {
    const at = ridePoint({ point, view: VIEW, size: SIZE });
    assert.ok(at, `a place for ${point.x},${point.y}`);
    assert.ok(at.x >= 8 && at.x + SIZE.width <= VIEW.width, `fit across: ${at.x}`);
    assert.ok(at.y >= 8 && at.y + SIZE.height <= VIEW.height, `fit down: ${at.y}`);
    assert.ok(at.x !== point.x || at.y !== point.y, 'never on the pointer itself');
  }
  assert.equal(ridePoint({ point: null, view: VIEW, size: SIZE }), null);
  assert.equal(ridePoint({ view: VIEW, size: SIZE }), null);
  // further below the pointer when asked for it
  const small = { width: 200, height: 200 };
  const near = ridePoint({ point: { x: 200, y: 100 }, view: VIEW, size: small, offset: 0 });
  const far = ridePoint({ point: { x: 200, y: 100 }, view: VIEW, size: small, offset: 1 });
  assert.ok(far.y > near.y);
});

test('she wanders onto a window big enough, with room above it, and stays in view', async () => {
  const { seatBetween } = await load();
  const windows = [
    { id: 'big', name: 'big', x: 200, y: 500, w: 700, h: 300 },
    { id: 'small', name: 'small', x: 100, y: 500, w: 200, h: 100 },   // too small
    { id: 'above', name: 'above', x: 100, y: -300, w: 600, h: 200 },  // off the top of the screen
    { id: 'noroom', name: 'noroom', x: 100, y: 100, w: 600, h: 300 }, // no room above it for her
    { id: 'low', name: 'low', x: 0, y: 790, w: 600, h: 200 },         // at the bottom edge
  ];
  const big = seatBetween({ windows, view: { width: 1200, height: 800 }, size: SIZE, random: () => 0 });
  assert.deepEqual(big, { id: 'big', x: 400, y: 502 }); // centred on its top edge, her feet just over it
  const low = seatBetween({ windows, view: { width: 1200, height: 800 }, size: SIZE, random: () => 0.99 });
  assert.equal(low.id, 'low');
  assert.ok(low.y <= 800 - 8, 'never below the bottom of the screen');
  assert.ok(low.x >= 8 && low.x + SIZE.width <= 1200);
  assert.equal(seatBetween({ windows: windows.filter((w) => w.id !== 'big' && w.id !== 'low'), view: VIEW, size: SIZE }), null);
  assert.equal(seatBetween({ windows: [], view: VIEW, size: SIZE }), null);
});

test('the Quiet switch silences what she says on her own, and nothing else', async () => {
  const { quietAllows, QUIET_KINDS } = await load();
  assert.deepEqual([...QUIET_KINDS], ['life', 'answer', 'alert']);
  assert.equal(quietAllows({ quiet: true, kind: 'life' }), false);
  assert.equal(quietAllows({ quiet: true, kind: 'answer' }), true);
  assert.equal(quietAllows({ quiet: true, kind: 'alert' }), true);
  assert.equal(quietAllows({ quiet: false, kind: 'life' }), true);
  assert.equal(quietAllows({ kind: 'life' }), true);
});

test('she takes her orders in French, English and Russian', async () => {
  const { parsePresence } = await load();
  const cases = [
    ['capri, va dormir', 'sleep'],
    ['va te coucher', 'sleep'],
    ['Réveille-toi !', 'wake'],
    ['reveille toi', 'wake'],
    ['tais-toi', 'quiet'],
    ['chut', 'quiet'],
    ['tu peux parler', 'loud'],
    ['go to sleep', 'sleep'],
    ['wake up', 'wake'],
    ['be quiet', 'quiet'],
    ['you can talk', 'loud'],
    ['иди спать', 'sleep'],
    ['проснись', 'wake'],
    ['замолчи', 'quiet'],
    ['говори', 'loud'],
  ];
  for (const [text, verb] of cases) assert.equal(parsePresence(text), verb, text);
});

test('a sentence about sleeping is not an order, and a longer word is not a phrase', async () => {
  const { parsePresence } = await load();
  assert.equal(parsePresence("I can't sleep"), null);
  assert.equal(parsePresence('je n’arrive pas à dormir'), null);
  assert.equal(parsePresence('silencieux'), null, 'a longer word is not the phrase');
  assert.equal(parsePresence('dorsal'), null, 'a longer word is not the phrase');
  assert.equal(parsePresence('I would like you to please go to sleep right now'), null, 'too long to be an order');
  assert.equal(parsePresence(''), null);
  assert.equal(parsePresence('bonjour'), null);
});

test('the overlay piece reads her config, keeps quiet, and moves her when she rides', async () => {
  const { Presence } = await load();
  const places = [];
  const panel = { quiet: null, setQuiet(on) { this.quiet = on; } };
  const capri = {
    pos: { x: 0, y: 0 }, stance: 'stand', busy: false,
    view: { w: 800, h: 600 }, // the overlay's own view shape
    place() { places.push({ x: this.pos.x, y: this.pos.y }); },
  };
  const presence = new Presence({ capri, panel, host: {} });
  presence.configure({ ride: true, scale: 0.6, quiet: true, lang: 'fr' });
  assert.equal(presence.size, 'medium');
  assert.equal(presence.allows('life'), false);
  assert.equal(presence.allows('alert'), true);
  assert.equal(presence.setQuiet(false), false);
  assert.equal(panel.quiet, false);

  presence.tick(1000, { x: 400, y: 300 });
  assert.equal(places.length, 1, 'she moved once');
  assert.ok(capri.pos.x > 0 && capri.pos.y > 0);
  assert.ok(capri.pos.x + 211 <= 800, `across: ${capri.pos.x}`);
  assert.ok(capri.pos.y + 319 <= 600, `down: ${capri.pos.y}`);

  presence.tick(1100, { x: 410, y: 300 }); // too soon: the pointer is not followed that fast
  assert.equal(places.length, 1);
  presence.tick(1400, { x: 420, y: 300 });
  assert.equal(places.length, 2);

  capri.busy = true; // in the middle of something: she stays where she is
  const held = { ...capri.pos };
  presence.tick(2000, { x: 100, y: 100 });
  assert.deepEqual(capri.pos, held);
  assert.equal(presence.idleSince, null);
});

test('she keeps her own moves: a fall, a window she moves, a job, and a moment after', async () => {
  const { Presence } = await load();
  const places = [];
  const capri = {
    pos: { x: 0, y: 0 }, stance: 'fall', busy: false, holding: null, dragging: false,
    view: { width: 800, height: 600 },
    place() { places.push({ x: this.pos.x, y: this.pos.y }); },
  };
  const presence = new Presence({ capri });
  presence.configure({ ride: true, scale: 0.6 });

  presence.tick(1000, { x: 300, y: 300 });
  assert.equal(places.length, 0, 'no riding while she falls');

  capri.stance = 'stand'; // she lands
  presence.tick(1100, { x: 300, y: 300 });
  presence.tick(1700, { x: 300, y: 300 });
  assert.equal(places.length, 0, 'the pointer lets her land before it moves her again');
  presence.tick(1900, { x: 300, y: 300 });
  assert.equal(places.length, 1, 'then she rides again');

  capri.holding = 'w1'; // she is walking one of your windows to its new place
  presence.tick(2000, { x: 400, y: 300 });
  assert.equal(places.length, 1, 'no riding while she moves a window');
  capri.holding = null;
  presence.tick(2200, { x: 400, y: 300 });
  presence.tick(2800, { x: 400, y: 300 });
  assert.equal(places.length, 1, 'the window is set down before she rides again');
  presence.tick(3000, { x: 400, y: 300 });
  assert.equal(places.length, 2, 'then she rides again');

  const moved = { ...capri.pos };
  capri.busy = true; // a job of hers
  presence.tick(3100, { x: 100, y: 100 });
  assert.deepEqual(capri.pos, moved, 'a job keeps her where it needs her');
  assert.equal(presence.idleSince, null);
  capri.busy = false;
  presence.tick(3200, { x: 100, y: 100 });
  assert.deepEqual(capri.pos, moved);
  presence.tick(3900, { x: 100, y: 100 });
  assert.equal(places.length, 3);

  capri.dragging = true; // in your hand
  presence.tick(4000, { x: 500, y: 500 });
  assert.equal(places.length, 3);
  capri.dragging = false;

  presence.tick(4900, { x: 100, y: 100 });
  assert.equal(places.length, 3, 'out of your hand: a moment before she rides again');
  presence.tick(5700, { x: 200, y: 250 });
  assert.equal(places.length, 4);
  // a still pointer is not a reason to put her down again every 250 ms
  presence.tick(6000, { x: 200, y: 250 });
  assert.equal(places.length, 4);
  presence.tick(6300, { x: 500, y: 200 });
  assert.equal(places.length, 5);
});

test('wandering asks the watcher for the windows and sits her on one', async () => {
  const { Presence } = await load();
  const capri = { pos: { x: 0, y: 0 }, stance: 'stand', busy: false, view: { width: 1200, height: 800 }, place() {} };
  const host = { windows: async () => [{ id: 'w1', x: 200, y: 500, w: 700, h: 300 }] };
  const presence = new Presence({ capri, host });
  presence.configure({ wanderWindows: true, scale: 0.6 });
  const seat = await presence.wander(0);
  assert.equal(seat.id, 'w1');
  assert.equal(capri.pos.x, seat.x);
  assert.equal(capri.pos.y, seat.y);
  // a watcher that is missing or fails is not a crash
  const alone = new Presence({ capri });
  alone.configure({ wanderWindows: true });
  assert.equal(await alone.wander(0), null);
  const broken = new Presence({ capri, host: { windows: async () => { throw new Error('nope'); } } });
  assert.equal(await broken.wander(0), null);
});
