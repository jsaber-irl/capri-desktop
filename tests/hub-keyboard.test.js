'use strict';

// Her main menu's keyboard wiring: the page loads nav-keys.js before it uses it, and the window does
// the three things the roadmap asks of it — a trap that keeps Tab inside, an Escape that gives back
// an armed delete before it closes anything, and arrows through the services. The page itself needs a
// real window, so this checks the wiring rather than the behaviour: what the behaviour does is
// covered by tests/nav-keys.test.js.
//   node --test tests/hub-keyboard.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', file), 'utf8');

test('the hub loads the keyboard layer before its own script, and inside its own policy', () => {
  const html = read('hub.html');
  const nav = html.indexOf('js/nav-keys.js');
  const hub = html.indexOf('js/hub.js');
  assert.ok(nav > 0, 'nav-keys.js is on the page');
  assert.ok(nav < hub, 'and before the script that uses it');
  assert.match(html, /script-src 'self'/, 'a script from this origin is allowed');
});

test('the window traps Tab, asks what Escape means, and walks the services with arrows', () => {
  const source = read('js/hub.js');
  assert.match(source, /nav\.attachTrap\(document, \{ onEscape: keyboardEscape \}\)/, 'Tab stays in the window');
  assert.match(source, /nav\.escapeAction\?\.\(\{ armed: armed\.size > 0, openPanel:/, 'Escape reads the state before it acts');
  assert.match(source, /nav\.stepIndex\(at, list\.length, event\.key\)/, 'the services are walked with the arrows');
  assert.match(source, /window\.hub\.close\(\)/, 'Escape still closes the window when there is nothing to cancel');
  assert.match(source, /focusFirst\(\);/, 'the window opens on a control');
});

test('an armed delete can be taken back: Escape restores its label and its timer is cleared', () => {
  const source = read('js/hub.js');
  assert.match(source, /const entry = \{ label, timer: 0 \};/, 'the label is kept, so it can be put back');
  assert.match(source, /armed\.set\(button, entry\)/);
  assert.match(source, /clearTimeout\(armed\.get\(button\)\.timer\)/, 'the second press cancels the first timer');
  assert.match(source, /function disarmAll\(\)/, 'and Escape can disarm them all');
  assert.match(source, /button\.textContent = entry\.label;/, 'the button reads as it did before');
});
