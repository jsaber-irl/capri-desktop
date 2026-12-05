'use strict';

// Clicking what an assistant is doing brings its own application forward (src/main/assistant-apps.js).
// The application is only activated or focused by name: nothing is typed, clicked or resized.
//   node --test tests/assistant-apps.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { appFor, focus } = require('../src/main/assistant-apps');

test('every assistant has the application that owns it, on every platform', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    for (const assistant of ['freebuff', 'agy', 'opencode', 'codex']) {
      assert.ok(appFor(assistant, platform), `${assistant} on ${platform}`);
    }
  }
  assert.equal(appFor('freebuff', 'darwin'), 'Freebuff');
  assert.equal(appFor('agy', 'darwin'), 'Antigravity');
  assert.equal(appFor('freebuff', 'linux'), 'freebuff');
  assert.equal(appFor('claude', 'darwin'), '', 'Claude Code is a terminal, not the chat app');
  assert.equal(appFor('nope', 'darwin'), '');
  assert.equal(appFor('', 'darwin'), '');
});

test('on macOS it activates the application and runs nothing else', async () => {
  const calls = [];
  const result = await focus({ assistant: 'freebuff', project: 'capri-desktop-v2' }, {
    platform: 'darwin',
    exec: async (command, args, options) => { calls.push({ command, args, options }); },
  });
  assert.equal(result.ok, true);
  assert.equal(result.app, 'Freebuff');
  assert.deepEqual(calls.map((call) => [call.command, call.args]), [['open', ['-a', 'Freebuff']]]);
  assert.ok(calls[0].options.timeout > 0, 'it gives up instead of hanging');
});

test('an unknown assistant, or an application that is not there, says so', async () => {
  const nothing = async () => {};
  assert.deepEqual(await focus({ assistant: 'nope' }, { platform: 'darwin', exec: nothing }), { ok: false, reason: 'unknown' });
  const missing = await focus({ assistant: 'codex' }, {
    platform: 'darwin',
    exec: async () => { throw new Error('Unable to find application'); },
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'notfound');
  assert.equal(missing.app, 'Codex');
});
