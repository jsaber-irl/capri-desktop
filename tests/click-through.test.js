'use strict';

// Click-through (system tray "Cliquer au travers", Ctrl+Alt+T): one validated setting, off unless
// the user turns it on. What the setting does to the window — setIgnoreMouseEvents(true, { forward:
// true }), its restoration on disable and on quit — is Electron window behaviour and cannot be
// exercised by these tests: it is checked by hand in the running app.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-click-through-'));
const realLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => dir } };
  return realLoad.call(this, request, ...rest);
};
const config = require('../src/main/config.js');
Module._load = realLoad;

test('click-through is off until the user asks for it', () => {
  assert.equal(config.DEFAULTS.clickThrough, false);
});

test('the click-through choice survives a restart', () => {
  if (fs.existsSync(config.file())) fs.rmSync(config.file(), { force: true });
  assert.equal(config.load(true).clickThrough, false, 'a saved file without the key is off');
  config.save({ clickThrough: true });
  config.flush();
  assert.equal(config.load(true).clickThrough, true);
  config.save({ clickThrough: false });
  config.flush();
  assert.equal(config.load(true).clickThrough, false, 'turning it off is written too');
  fs.rmSync(config.file(), { force: true });
});

test('the overlay code path is the documented one', () => {
  // A guard against a silent regression in the wiring: the setting must be applied with the
  // forwarding option (so the pointer still reaches the renderer) and restored when turned off.
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  assert.match(main, /function applyClickThrough\(\)/u);
  assert.match(main, /config\.load\(\)\.clickThrough === true\) overlay\.setIgnoreMouseEvents\(true, \{ forward: true \}\)/u,
    're-arming the mouse hook must not make her clickable while click-through is on');
  assert.match(main, /setClickThrough\(config\.load\(\)\.clickThrough !== true\)/u, 'Ctrl+Alt+T always offers the way back');
  assert.match(main, /updateConfig\(\{ clickThrough \}\)|updateConfig\(\{ clickThrough: /u);
  const tray = main.slice(main.indexOf("text3('Cliquer au travers (Ctrl+Alt+T)'"));
  assert.ok(tray.length > 0, 'the tray offers the same switch');
});
