'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { arrange } = require('../src/main/system');

// A 1440x900 display at 2x, and a screen that leaves DIPs as they are: the
// expected placed rectangle is then the left half with its 7 DIP edge, doubled.
const display = { workArea: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 2 };
const screen = { dipToScreenRect: (_display, rect) => rect };
const find = async (name) => ({ name, ids: [42] });

function fakePowerShell(...replies) {
  const calls = [];
  const powershell = async (script) => {
    calls.push(script);
    return replies.shift() ?? '';
  };
  return { calls, powershell };
}

test('arrange moves the window and its undo puts back the bounds it had', async () => {
  const ps = fakePowerShell('ok 100 50 800 600', 'ok 100 50 800 600');
  const result = await arrange('Chrome', 'left', display, { win: true, find, powershell: ps.powershell, screen });

  assert.equal(result.found, true);
  assert.equal(result.name, 'Chrome');
  assert.equal(typeof result.undo, 'function');
  assert.equal(ps.calls.length, 1);
  assert.match(ps.calls[0], /Move\(\$h, -14, 0, 748, 914, -1, -1, -1, -1\)/); // left half + 7 DIP each side at 2x

  assert.equal(await result.undo(), true);
  assert.equal(ps.calls.length, 2);
  assert.match(ps.calls[1], /Move\(\$h, 100, 50, 800, 600, -14, 0, 748, 914\)/);
});

test('arrange offers no undo when the window refuses to move', async () => {
  const ps = fakePowerShell('denied');
  const result = await arrange('Chrome', 'right', display, { win: true, find, powershell: ps.powershell, screen });

  assert.deepEqual(result, { found: false, name: 'Chrome' });
  assert.equal(ps.calls.length, 1);
});

test('undo leaves alone a window the user moved since Capri placed it', async () => {
  // The helper answers "moved" instead of moving: its check is where Capri left
  // the window, not where it is now.
  const ps = fakePowerShell('ok 100 50 800 600', 'moved');
  const result = await arrange('Chrome', 'left', display, { win: true, find, powershell: ps.powershell, screen });

  assert.equal(await result.undo(), false);
  assert.match(ps.calls[1], /Move\(\$h, 100, 50, 800, 600, -14, 0, 748, 914\)/);
  assert.deepEqual(ps.calls.slice(2), []); // no second attempt, no fallback move
});

test('an undo that the window refuses reports false instead of throwing', async () => {
  const ps = fakePowerShell('ok 10 20 300 200', 'denied');
  const result = await arrange('Chrome', 'left', display, { win: true, find, powershell: ps.powershell, screen });

  assert.equal(await result.undo(), false);
});

test('arrange does nothing outside Windows', async () => {
  const ps = fakePowerShell('ok 1 2 3 4');
  assert.equal(await arrange('Chrome', 'left', display, { win: false, find, powershell: ps.powershell, screen }), null);
  assert.equal(ps.calls.length, 0);
});
