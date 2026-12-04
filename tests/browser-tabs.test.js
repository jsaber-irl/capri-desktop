'use strict';

// These are unit tests with fake operating-system responses, not real browser-close tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  browserKey, browserCloseCapability, createBrowserTabCloser, safeHttpUrl,
} = require('../src/main/browser-tabs');
const { refusal } = require('../src/main/refusals');

test('detects supported browser identities without claiming a Linux close adapter', () => {
  assert.equal(browserKey('Google Chrome'), 'chrome');
  assert.equal(browserKey('msedge'), 'edge');
  assert.equal(browserKey('Firefox'), 'firefox');
  assert.equal(browserKey('Safari'), 'safari');
  assert.equal(browserKey('Brave'), null);
  assert.equal(browserCloseCapability('darwin', 'Safari').available, true);
  assert.equal(browserCloseCapability('darwin', 'Firefox').available, false);
  assert.equal(browserCloseCapability('win32', 'Firefox').available, true);
  assert.equal(browserCloseCapability('linux', 'Google Chrome').available, false);
});

test('only accepts an HTTP(S) tab address as a close target', () => {
  assert.equal(safeHttpUrl('https://music.youtube.com/watch?v=1'), 'https://music.youtube.com/watch?v=1');
  assert.equal(safeHttpUrl('file:///etc/passwd'), null);
  assert.equal(safeHttpUrl('javascript:close()'), null);
});

test('a Windows adapter success is returned only when the helper says it verified closure', async () => {
  const calls = [];
  const closer = createBrowserTabCloser({ platform: 'win32', execFile: (file, args, _options, callback) => {
    calls.push({ file, args });
    callback(null, JSON.stringify({ status: 'closed' }), '');
  } });
  const result = await closer.close({ browser: 'Google Chrome', url: 'https://music.youtube.com/watch?v=1' });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'closed');
  assert.ok(calls[0].args.includes('-File'));
  assert.ok(calls[0].args.some((arg) => arg.endsWith('browser-tab-close.ps1')));
});

test('a helper response without post-close verification is never reported as success', async () => {
  const closer = createBrowserTabCloser({ platform: 'win32', execFile: (_file, _args, _options, callback) => {
    callback(null, JSON.stringify({ status: 'not-verified' }), '');
  } });
  const result = await closer.close({ browser: 'Edge', url: 'https://example.com/' });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'not_closed');
});

test('Safari uses its current-tab AppleScript target and refuses an unverified result', async () => {
  let script = '';
  const closer = createBrowserTabCloser({ platform: 'darwin', execFile: (_file, args, _options, callback) => {
    script = args.find((arg) => arg.includes('bundle identifier')) || '';
    callback(null, 'not-verified', '');
  } });
  const result = await closer.close({ browser: 'Safari', url: 'https://example.com/' });
  assert.match(script, /current tab of front window/);
  assert.equal(result.ok, false);
});

// The media adapter reads the whole tab list, closes the exact tab it found, then reads the list
// again: every assertion below is about that sequence, never about a keystroke being "sent".
function mediaExec({ before = '', after = '', closeFails = null } = {}) {
  const calls = { lists: 0, closes: [] };
  const execFile = (file, args, _options, callback) => {
    const script = String(args?.[1] || '');
    if (file === 'powershell.exe') { callback(null, JSON.stringify({ status: 'closed' }), ''); return; }
    if (script.includes('URL of t')) {
      calls.lists += 1;
      callback(null, calls.lists === 1 ? before : after, '');
      return;
    }
    calls.closes.push(script);
    if (closeFails) { callback(closeFails, '', closeFails.stderr || ''); return; }
    callback(null, 'closed', '');
  };
  return { execFile, calls };
}

const MEDIA_TABS = [
  '1¦1¦https://open.spotify.com/track/1',
  '2¦3¦https://music.youtube.com/watch?v=abc',
  '2¦4¦https://www.deezer.com/fr/track/2',
].join('\n');

const mediaCloser = (execFile) => createBrowserTabCloser({
  platform: 'darwin', execFile, wait: async () => {},
});

test('a macOS media close targets the tab that holds the address and proves it by re-reading the list', async () => {
  const { execFile, calls } = mediaExec({
    before: MEDIA_TABS,
    after: '1¦1¦https://open.spotify.com/track/1\n2¦3¦https://www.deezer.com/fr/track/2',
  });
  const result = await mediaCloser(execFile).closeMedia({
    browser: 'Google Chrome', url: 'https://music.youtube.com/watch?v=abc',
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'closed');
  assert.equal(calls.lists, 2, 'the list is read before and after');
  assert.equal(calls.closes.length, 1, 'exactly one tab command is sent');
  assert.match(calls.closes[0], /delete tab 3 of window 2/u, 'the tab is addressed by its own position, not by what is in front');
  assert.doesNotMatch(calls.closes[0], /Ctrl|keystroke/u);
});

test('Safari closes its tabs with close, and only the matched one', async () => {
  const { execFile, calls } = mediaExec({
    before: ['1¦1¦https://open.spotify.com/track/1', '1¦2¦https://music.youtube.com/watch?v=abc'].join('\n'),
    after: '1¦1¦https://open.spotify.com/track/1',
  });
  const result = await mediaCloser(execFile).closeMedia({
    browser: 'Safari', url: 'https://music.youtube.com/watch?v=abc',
  });
  assert.equal(result.ok, true);
  assert.match(calls.closes[0], /tell application "Safari"/u);
  assert.match(calls.closes[0], /close tab 2 of window 1/u);
});

test('a tab that is still listed after the close is never reported as closed', async () => {
  const { execFile } = mediaExec({ before: MEDIA_TABS, after: MEDIA_TABS });
  const result = await mediaCloser(execFile).closeMedia({
    browser: 'Google Chrome', url: 'https://music.youtube.com/watch?v=abc',
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'not_closed');
  assert.match(result.reason, /n’a pas confirmé/u);
});

test('two tabs on the same address are refused instead of closed', async () => {
  const { execFile, calls } = mediaExec({
    before: '1¦1¦https://music.youtube.com/watch?v=abc\n1¦2¦https://music.youtube.com/watch?v=abc',
    after: '',
  });
  const result = await mediaCloser(execFile).closeMedia({
    browser: 'Google Chrome', url: 'https://music.youtube.com/watch?v=abc',
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'ambiguous');
  assert.equal(calls.closes.length, 0, 'nothing is closed when the player cannot be told apart');
});

test('an address that is no longer open closes nothing, and a refused Automation names the permission', async () => {
  const gone = mediaExec({ before: '1¦1¦https://open.spotify.com/track/1', after: '' });
  const missing = await mediaCloser(gone.execFile).closeMedia({
    browser: 'Google Chrome', url: 'https://music.youtube.com/watch?v=abc',
  });
  assert.equal(missing.ok, false);
  assert.equal(gone.calls.closes.length, 0);

  const denied = Object.assign(new Error('Not authorized to send Apple events (-1743)'), { code: 1 });
  const refused = mediaExec({ before: MEDIA_TABS, closeFails: denied });
  const result = await mediaCloser(refused.execFile).closeMedia({
    browser: 'Google Chrome', url: 'https://music.youtube.com/watch?v=abc',
  });
  assert.equal(result.status, 'permission_required');
  assert.match(result.reason, /Automatisation|Automation/u);
});

test('a platform without a verifiable media adapter refuses with the shared sentence', async () => {
  const calls = [];
  const closer = createBrowserTabCloser({
    platform: 'linux',
    execFile: (file) => { calls.push(file); },
  });
  const result = await closer.closeMedia({ browser: 'Google Chrome', url: 'https://music.youtube.com/watch?v=abc' });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'unsupported');
  assert.equal(result.reason, refusal('unsupported-platform', 'fr'));
  assert.equal(calls.length, 0, 'no process is started at all');
  assert.equal(closer.mediaCapability('Google Chrome').available, false);
});

test('a Windows media close goes through the verified helper and reports its own status', async () => {
  const calls = [];
  const closer = createBrowserTabCloser({ platform: 'win32', execFile: (file, args, _options, callback) => {
    calls.push({ file, args });
    callback(null, JSON.stringify({ status: 'closed' }), '');
  } });
  const result = await closer.closeMedia({ browser: 'Edge', url: 'https://music.youtube.com/watch?v=abc' });
  assert.equal(result.ok, true);
  assert.ok(calls[0].args.some((arg) => arg.endsWith('browser-tab-close.ps1')));
  assert.ok(calls[0].args.includes('msedge'));

  const notFront = createBrowserTabCloser({ platform: 'win32', execFile: (_f, _a, _o, callback) => callback(null, JSON.stringify({ status: 'target-mismatch' }), '') });
  const refused = await notFront.closeMedia({ browser: 'Edge', url: 'https://music.youtube.com/watch?v=abc' });
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /premier plan/u, 'the user is told to bring the tab forward');
});

test('a media close never accepts a non-HTTP target', async () => {
  const { execFile, calls } = mediaExec({ before: MEDIA_TABS, after: '' });
  const result = await mediaCloser(execFile).closeMedia({ browser: 'Google Chrome', url: 'javascript:close()' });
  assert.equal(result.status, 'invalid_target');
  assert.equal(calls.lists, 0);
});

test('a denied Apple Events request reports permission required without claiming closure', async () => {
  const closer = createBrowserTabCloser({ platform: 'darwin', execFile: (_file, _args, _options, callback) => {
    callback(Object.assign(new Error('Not authorized to send Apple events (-1743)'), { code: 1 }), '', '');
  } });
  const result = await closer.close({ browser: 'Safari', url: 'https://example.com/' });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'permission_required');
});
