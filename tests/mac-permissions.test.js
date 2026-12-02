'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  SETTINGS_URLS,
  PERMISSIONS_META,
  macPermissionsMenuItem,
  checkAccessibility,
  checkMicrophone,
  checkScreenRecording,
  checkAutomation,
  checkAllPermissions,
  openMacSettings,
  requestPermission,
  requestAutomationTarget,
  listMacWindows,
  moveMacWindow,
  focusMacWindow,
  closeMacApp,
  createMacPermissionsWindow,
  AUTOMATION_TARGETS,
} = require('../src/main/mac-permissions');
const { TRAY } = require('../src/main/labels');

test('SETTINGS_URLS maps to official macOS Privacy sections', () => {
  assert.equal(SETTINGS_URLS.accessibility, 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
  assert.equal(SETTINGS_URLS.microphone, 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  assert.equal(SETTINGS_URLS.screen, 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  assert.equal(SETTINGS_URLS.automation, 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation');
});

test('shows macPermissions menu item only on macOS and hides it on Windows/Linux', () => {
  const item = macPermissionsMenuItem('darwin', TRAY.fr.macPermissions, () => {});
  assert.equal(item.label, TRAY.fr.macPermissions);
  assert.equal(typeof item.click, 'function');
  assert.equal(macPermissionsMenuItem('win32', TRAY.fr.macPermissions, () => {}), null);
  assert.equal(macPermissionsMenuItem('linux', TRAY.fr.macPermissions, () => {}), null);
});

test('detects accessibility permission states without claiming to distinguish denial from not requested', () => {
  // Granted
  const mockGranted = { isTrustedAccessibilityClient: (prompt) => !prompt || true };
  assert.deepEqual(checkAccessibility({ systemPreferences: mockGranted, platform: 'darwin' }), {
    id: 'accessibility',
    status: 'granted',
    granted: true,
  });

  // The Electron API cannot distinguish a denial from an unrequested permission.
  const mockDenied = { isTrustedAccessibilityClient: () => false };
  assert.deepEqual(checkAccessibility({ systemPreferences: mockDenied, prompt: false, platform: 'darwin' }), {
    id: 'accessibility',
    status: 'action_required',
    granted: false,
  });

  // Action required (with prompt request)
  assert.deepEqual(checkAccessibility({ systemPreferences: mockDenied, prompt: true, platform: 'darwin' }), {
    id: 'accessibility',
    status: 'action_required',
    granted: false,
  });

  // Unknown (API missing)
  assert.deepEqual(checkAccessibility({ systemPreferences: {}, platform: 'darwin' }), {
    id: 'accessibility',
    status: 'unknown',
    granted: false,
  });

  // Unsupported (Windows/Linux)
  assert.deepEqual(checkAccessibility({ systemPreferences: mockGranted, platform: 'win32' }), {
    id: 'accessibility',
    status: 'unsupported',
    granted: false,
  });
});

test('detects microphone and screen recording permissions', () => {
  // Microphone granted
  const mockSys = {
    getMediaAccessStatus: (type) => (type === 'microphone' ? 'granted' : 'not-determined'),
  };
  assert.equal(checkMicrophone({ systemPreferences: mockSys, platform: 'darwin' }).status, 'granted');
  assert.equal(checkMicrophone({ systemPreferences: mockSys, platform: 'darwin' }).granted, true);

  // Screen recording not-determined (action required)
  assert.equal(checkScreenRecording({ systemPreferences: mockSys, platform: 'darwin' }).status, 'action_required');
  assert.equal(checkScreenRecording({ systemPreferences: mockSys, platform: 'darwin' }).granted, false);

  // Unsupported platform
  assert.equal(checkMicrophone({ systemPreferences: mockSys, platform: 'linux' }).status, 'unsupported');
  assert.equal(checkScreenRecording({ systemPreferences: mockSys, platform: 'win32' }).status, 'unsupported');
});

test('Automation remains unknown until an explicit Apple Events probe', async () => {
  let called = false;
  const mockExecSuccess = (_cmd, _args, _opts, cb) => { called = true; cb(null, 'Finder\n'); };
  const passive = await checkAutomation({ exec: mockExecSuccess, platform: 'darwin' });
  assert.equal(passive.status, 'unknown');
  assert.equal(called, false);

  // Success
  const resSuccess = await checkAutomation({ exec: mockExecSuccess, platform: 'darwin', probe: true });
  assert.equal(resSuccess.status, 'granted');
  assert.equal(resSuccess.granted, true);

  // TCC Error -1743 (not permitted)
  const mockExecDenied = (_cmd, _args, _opts, cb) => cb(new Error('execution error: -1743 (Not authorized to send Apple events)'));
  const resDenied = await checkAutomation({ exec: mockExecDenied, platform: 'darwin', probe: true });
  assert.equal(resDenied.status, 'denied');
  assert.equal(resDenied.granted, false);

  // Non-darwin platform
  const resWin = await checkAutomation({ platform: 'win32' });
  assert.equal(resWin.status, 'unsupported');
});

test('automation requests send a read-only Apple Event to an allowlisted target and report the actual result', async () => {
  const calls = [];
  const success = (command, args, _opts, cb) => {
    calls.push({ command, args });
    if (command === 'pgrep') return cb(null, '123');
    cb(null, 'playing');
  };
  const systemEvents = await requestAutomationTarget('systemEvents', { exec: success, platform: 'darwin' });
  assert.equal(systemEvents.status, 'granted');
  assert.equal(systemEvents.requestSent, true);
  assert.deepEqual(calls[0].args, ['-e', 'tell application "System Events" to get name of first process whose visible is true']);

  calls.length = 0;
  const spotify = await requestAutomationTarget('spotify', { exec: success, platform: 'darwin' });
  assert.equal(spotify.status, 'granted');
  assert.equal(spotify.playbackReadable, true);
  assert.equal(calls[1].command, 'osascript');
  assert.match(calls[1].args[1], /tell application "Spotify" to get name/);
  assert.match(calls[2].args[1], /tell application "Spotify" to get player state/);

  calls.length = 0;
  const deezer = await requestAutomationTarget('deezer', { exec: success, platform: 'darwin' });
  assert.equal(deezer.status, 'granted');
  assert.deepEqual(calls[0].args, ['-x', 'Deezer']);
  assert.match(calls[1].args[1], /tell application "Deezer" to get name/);
  assert.match(calls[2].args[1], /tell application "Deezer" to get player state/);

  let sent = false;
  const notRunning = await requestAutomationTarget('spotify', {
    exec: (command, _args, _opts, cb) => { sent ||= command === 'osascript'; cb(new Error('not running')); },
    platform: 'darwin',
  });
  assert.equal(notRunning.status, 'unknown');
  assert.equal(notRunning.requestSent, false);
  assert.equal(sent, false);

  const denied = await requestAutomationTarget('systemEvents', {
    exec: (_command, _args, _opts, cb) => cb(new Error('execution error: -1743 not authorized to send Apple Events')),
    platform: 'darwin',
  });
  assert.equal(denied.status, 'denied');
  assert.equal(denied.granted, false);
  assert.equal(denied.requestSent, true);
  assert.equal((await requestAutomationTarget('anything', { platform: 'darwin' })).ok, false);
});

test('Section 13 exposes per-target request, settings, verification, and macOS instructions controls', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/mac-permissions.html'), 'utf8');
  assert.match(html, /data-target="systemEvents"/);
  assert.match(html, /data-target="spotify"/);
  assert.match(html, /data-target="deezer"/);
  assert.match(html, /data-target="musicPlayback"/);
  assert.match(html, /id="browser-targets"/);
  assert.equal((html.match(/data-target-request/g) || []).length, 4);
  assert.equal((html.match(/data-target-settings/g) || []).length, 4);
  assert.equal((html.match(/data-target-verify/g) || []).length, 4);
  assert.equal(
    AUTOMATION_TARGETS.musicPlayback.descFr,
    'La vérification interroge l’état de lecture de Deezer et Apple Music, uniquement si l’application est déjà ouverte.',
  );
  assert.match(html, /La vérification interroge l’état de lecture de Deezer et Apple Music, uniquement si l’application est déjà ouverte\./);
  assert.match(html, /<summary class="inst-label">Instructions macOS<\/summary>/);
  assert.match(PERMISSIONS_META.automation.instructionsFr, /Réglages Système → Confidentialité et sécurité → Automatisation/);
  for (const id of ['chrome', 'brave', 'edge', 'vivaldi', 'opera', 'safari']) {
    assert.equal(AUTOMATION_TARGETS[id].browser, true, id);
  }
  assert.equal(AUTOMATION_TARGETS.chrome.targetApp, 'Google Chrome');
  assert.equal(AUTOMATION_TARGETS.safari.targetApp, 'Safari');
});

test('the combined Deezer/Apple Music check queries only already running apps and never launches one', async () => {
  const calls = [];
  const nothingRunning = await requestAutomationTarget('musicPlayback', {
    exec: (command, args, _opts, cb) => { calls.push([command, args]); cb(new Error('no such process')); },
    platform: 'darwin',
  });
  assert.equal(nothingRunning.status, 'unknown');
  assert.equal(nothingRunning.requestSent, false);
  assert.match(nothingRunning.error, /déjà ouvertes/);
  assert.equal(calls.every(([command]) => command === 'pgrep'), true, 'no Apple Event is sent to a closed app');

  // Deezer alone is open: only Deezer is addressed.
  const opened = [];
  const deezerOnly = await requestAutomationTarget('musicPlayback', {
    exec: (command, args, _opts, cb) => {
      opened.push([command, args]);
      if (command === 'pgrep' && args[1] === 'Deezer') return cb(null, '42');
      if (command === 'pgrep') return cb(new Error('no such process'));
      return cb(null, 'playing');
    },
    platform: 'darwin',
  });
  assert.equal(deezerOnly.status, 'granted');
  assert.equal(deezerOnly.granted, true);
  assert.equal(deezerOnly.targetApp, 'Deezer');
  // The standard event asks macOS, then the playback query says what can be read.
  const deezerEvents = opened.filter(([command]) => command === 'osascript').map(([, args]) => args[1]);
  assert.deepEqual(deezerEvents.map((script) => (/get name$/u.test(script) ? 'name' : 'state')), ['name', 'state']);

  // A failing Deezer event raises the System Events dialog that was missing.
  const fallback = [];
  const blocked = await requestAutomationTarget('musicPlayback', {
    exec: (command, args, _opts, cb) => {
      fallback.push([command, args]);
      if (command === 'pgrep' && args[1] === 'Deezer') return cb(null, '42');
      if (command === 'pgrep') return cb(new Error('no such process'));
      if (/System Events/.test(args[1])) return cb(null, 'Finder');
      return cb(new Error('execution error: Application isn’t running. (-600)'));
    },
    platform: 'darwin',
  });
  assert.equal(blocked.status, 'unknown');
  assert.equal(blocked.requestSent, true);
  assert.equal(blocked.systemEvents.status, 'granted');
  assert.match(fallback.find(([, args]) => /System Events/.test(args[1]))[1][1], /tell application "System Events"/);
});

test('a Deezer that answers Apple Events without a playback dictionary still reports the permission granted', async () => {
  const scripts = [];
  const result = await requestAutomationTarget('deezer', {
    exec: (command, args, _opts, cb) => {
      if (command === 'pgrep') return cb(null, '42');
      scripts.push(args[1]);
      if (/to get name$/u.test(args[1])) return cb(null, 'Deezer');
      // Deezer 8 is an Electron app: it has no `player state` command at all.
      return cb(new Error('execution error: Deezer got an error: Can’t get player state. (-1728)'));
    },
    platform: 'darwin',
  });
  assert.equal(result.status, 'granted');
  assert.equal(result.granted, true);
  assert.equal(result.requestSent, true);
  assert.equal(result.playbackReadable, false);
  assert.match(result.note, /ne répond pas à la requête de lecture/u);
  assert.match(result.note, /aucun dictionnaire AppleScript/u, 'the granted switch is explained, not left as a mystery');
  assert.deepEqual(scripts.map((script) => (/get name$/u.test(script) ? 'name' : 'state')), ['name', 'state']);
});

test('browser automation probes only a running allowlisted browser and reads its window count', async () => {
  const calls = [];
  const success = (command, args, _opts, cb) => {
    calls.push({ command, args });
    if (command === 'pgrep') return cb(null, '123');
    cb(null, '2');
  };
  const chrome = await requestAutomationTarget('chrome', { exec: success, platform: 'darwin' });
  assert.equal(chrome.status, 'granted');
  assert.equal(chrome.requestSent, true);
  assert.deepEqual(calls[0].args, ['-x', 'Google Chrome']);
  assert.equal(calls[1].command, 'osascript');
  assert.match(calls[1].args[1], /tell application "Google Chrome" to count windows/);

  let sent = false;
  const notRunning = await requestAutomationTarget('safari', {
    exec: (command, _args, _opts, cb) => {
      if (command === 'osascript') sent = true;
      cb(new Error('not running'));
    },
    platform: 'darwin',
  });
  assert.equal(notRunning.status, 'unknown');
  assert.equal(notRunning.requestSent, false);
  assert.equal(sent, false);
  assert.match(notRunning.error, /Safari/);
});

test('checkAllPermissions aggregates global status and counts', async () => {
  const mockSys = {
    isTrustedAccessibilityClient: () => true,
    getMediaAccessStatus: (type) => (type === 'microphone' ? 'granted' : 'denied'),
  };
  const mockExec = (_cmd, _args, _opts, cb) => cb(null, 'System Events');

  const res = await checkAllPermissions({
    systemPreferences: mockSys,
    exec: mockExec,
    platform: 'darwin',
  });

  assert.equal(res.isMac, true);
  assert.equal(res.total, 4);
  // Accessibility and microphone granted; screen denied; Automation is passively unknown.
  assert.equal(res.grantedCount, 2);
  assert.equal(res.allGranted, false);
  assert.ok(res.permissions.accessibility.granted);
  assert.ok(res.permissions.microphone.granted);
  assert.ok(!res.permissions.screen.granted);
  assert.equal(res.permissions.automation.status, 'unknown');
});

test('openMacSettings dispatches correct deep link to shell', async () => {
  let openedUrl = '';
  const mockShell = {
    openExternal: async (url) => { openedUrl = url; return true; },
  };

  assert.equal(await openMacSettings('accessibility', { shell: mockShell, platform: 'darwin' }), true);
  assert.equal(openedUrl, SETTINGS_URLS.accessibility);

  assert.equal(await openMacSettings('microphone', { shell: mockShell, platform: 'darwin' }), true);
  assert.equal(openedUrl, SETTINGS_URLS.microphone);

  assert.equal(await openMacSettings('screen', { shell: mockShell, platform: 'darwin' }), true);
  assert.equal(openedUrl, SETTINGS_URLS.screen);

  assert.equal(await openMacSettings('automation', { shell: mockShell, platform: 'darwin' }), true);
  assert.equal(openedUrl, SETTINGS_URLS.automation);

  // Windows/Linux ignores call
  assert.equal(await openMacSettings('accessibility', { shell: mockShell, platform: 'win32' }), false);
});

test('requestPermission prompts or opens settings per permission type', async () => {
  let accessibilityPrompted = false;
  let micAsked = false;
  let openedSettings = '';

  const mockSys = {
    isTrustedAccessibilityClient: (prompt) => { if (prompt) accessibilityPrompted = true; return false; },
    getMediaAccessStatus: () => 'granted',
    askForMediaAccess: async () => { micAsked = true; return true; },
  };
  const mockShell = {
    openExternal: async (url) => { openedSettings = url; return true; },
  };

  // Accessibility
  await requestPermission('accessibility', { systemPreferences: mockSys, shell: mockShell, platform: 'darwin' });
  assert.equal(accessibilityPrompted, true);
  assert.equal(openedSettings, SETTINGS_URLS.accessibility);

  // Microphone
  await requestPermission('microphone', { systemPreferences: mockSys, shell: mockShell, platform: 'darwin' });
  assert.equal(micAsked, true);

  // Screen
  await requestPermission('screen', { systemPreferences: mockSys, shell: mockShell, platform: 'darwin' });
  assert.equal(openedSettings, SETTINGS_URLS.screen);
});

test('permissions IPC rejects renderer callers outside its dedicated window', async () => {
  const handlers = new Map();
  const listeners = new Map();
  let denied = false;
  let appleEventsSent = 0;
  const ipcMain = {
    handle: (channel, handler) => handlers.set(channel, handler),
    on: (channel, handler) => listeners.set(channel, handler),
  };
  class FakeWindow {
    constructor() {
      this.destroyed = false;
      this.webContents = { mainFrame: {}, send() {} };
    }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    show() {}
    focus() {}
    removeMenu() {}
    loadURL() {}
    once() {}
    on() {}
    close() { this.destroyed = true; }
  }
  const api = createMacPermissionsWindow({
    BrowserWindow: FakeWindow,
    ipcMain,
    shell: { openExternal: async () => true },
    systemPreferences: { isTrustedAccessibilityClient: () => true, getMediaAccessStatus: () => 'granted' },
    platform: 'darwin',
    exec: (_command, _args, _opts, cb) => {
      appleEventsSent += 1;
      cb(denied ? new Error('execution error: -1743 not authorized to send Apple Events') : null, 'Safari');
    },
  });
  api.show();
  const authorized = { sender: api.show().webContents, senderFrame: api.show().webContents.mainFrame };
  const unauthorized = { sender: {}, senderFrame: {} };
  await assert.rejects(handlers.get('macPermissions:getStatus')(unauthorized), /Unauthorized/);
  const state = await handlers.get('macPermissions:getStatus')(authorized);
  assert.equal(state.isMac, true);
  assert.equal(state.permissions.automation.status, 'unknown');
  assert.equal(state.automationTargets.length, 10);
  assert.equal(state.automationTargets[0].status, 'unknown');
  assert.equal(state.automationTargets.find((target) => target.targetId === 'chrome').browser, true);
  assert.equal(await handlers.get('macPermissions:openSettings')(authorized, 'arbitrary'), false);
  const probeResult = await handlers.get('macPermissions:automationProbe')(authorized, { targetId: 'systemEvents', verify: false });
  assert.equal(probeResult.status, 'granted');
  assert.equal(probeResult.requestSent, true);
  assert.equal(probeResult.automationTargets[0].status, 'granted');
  denied = true;
  const deniedResult = await handlers.get('macPermissions:automationProbe')(authorized, { targetId: 'systemEvents', verify: false });
  assert.equal(deniedResult.status, 'denied');
  const afterDenied = appleEventsSent;
  const noRepeat = await handlers.get('macPermissions:automationProbe')(authorized, { targetId: 'systemEvents', verify: false });
  assert.equal(noRepeat.requestSent, false);
  assert.equal(appleEventsSent, afterDenied);
  const explicitVerify = await handlers.get('macPermissions:automationProbe')(authorized, { targetId: 'systemEvents', verify: true });
  assert.equal(explicitVerify.status, 'denied');
  assert.equal(appleEventsSent, afterDenied + 1);
  await assert.rejects(handlers.get('macPermissions:automationProbe')(unauthorized, { targetId: 'systemEvents', verify: false }), /Unauthorized/);
  assert.equal((await handlers.get('macPermissions:automationProbe')(authorized, { targetId: 'arbitrary', verify: false })).ok, false);
  listeners.get('macPermissions:close')({ ...unauthorized });
  assert.equal(api.isOpen(), true);
});

test('a previously authorised target opens as granted and a new grant is remembered', async () => {
  const handlers = new Map();
  const saved = [];
  const execCalls = [];
  const cache = { spotify: true };
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler), on() {} };
  class FakeWindow {
    constructor() {
      this.destroyed = false;
      this.webContents = { mainFrame: {}, send() {}, once() {} };
    }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    show() {}
    focus() {}
    removeMenu() {}
    loadURL() {}
    once() {}
    on() {}
    close() { this.destroyed = true; }
  }
  const api = createMacPermissionsWindow({
    BrowserWindow: FakeWindow,
    ipcMain,
    shell: { openExternal: async () => true },
    systemPreferences: { isTrustedAccessibilityClient: () => true, getMediaAccessStatus: () => 'granted' },
    platform: 'darwin',
    getAutomationCache: () => cache,
    setAutomationGranted: (targetId, granted) => saved.push({ targetId, granted }),
    exec: (command, _args, _opts, callback) => {
      execCalls.push(command);
      if (command === 'pgrep') return callback(null, '123');
      callback(null, 'playing');
    },
  });
  const win = api.show();
  const authorized = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  const state = await handlers.get('macPermissions:getStatus')(authorized);
  const spotify = state.automationTargets.find((target) => target.targetId === 'spotify');
  const deezer = state.automationTargets.find((target) => target.targetId === 'deezer');
  assert.equal(spotify.status, 'granted');
  assert.equal(spotify.cached, true);
  assert.equal(deezer.status, 'unknown');
  assert.equal(state.permissions.automation.status, 'granted');
  assert.deepEqual(execCalls, [], 'opening the window does not send any Apple Event');

  // A feature used meanwhile (Spotify/Deezer, a browser tab) records its grant;
  // the permissions window picks it up without another check.
  cache.deezer = true;
  const external = await handlers.get('macPermissions:getStatus')(authorized);
  assert.equal(external.automationTargets.find((target) => target.targetId === 'deezer').status, 'granted');
  assert.deepEqual(execCalls, [], 'an already authorised target needs no new Apple Event');

  const probe = await handlers.get('macPermissions:automationProbe')(authorized, { targetId: 'deezer', verify: false });
  assert.equal(probe.status, 'granted');
  assert.deepEqual(saved, [{ targetId: 'deezer', granted: true }]);
  const after = await handlers.get('macPermissions:getStatus')(authorized);
  assert.equal(after.automationTargets.find((target) => target.targetId === 'deezer').status, 'granted');
});

test('the permissions window focuses and requests the browser target asked by translation', () => {
  const sent = [];
  let loaded = null;
  let ready = null;
  class FakeWindow {
    constructor() {
      this.destroyed = false;
      this.webContents = {
        mainFrame: {},
        send: (channel, payload) => sent.push({ channel, payload }),
        once: (event, callback) => { if (event === 'did-finish-load') loaded = callback; },
      };
    }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    show() {}
    focus() {}
    removeMenu() {}
    loadURL() {}
    once(event, callback) { if (event === 'ready-to-show') ready = callback; }
    on() {}
    close() { this.destroyed = true; }
  }
  const api = createMacPermissionsWindow({
    BrowserWindow: FakeWindow,
    ipcMain: { handle() {}, on() {} },
    shell: { openExternal: async () => true },
    systemPreferences: { isTrustedAccessibilityClient: () => true, getMediaAccessStatus: () => 'granted' },
    platform: 'darwin',
    exec: (_command, _args, _opts, cb) => cb(null, '1'),
  });
  api.show({ targetId: 'safari', request: true });
  loaded?.();
  ready?.();
  assert.deepEqual(sent.find((entry) => entry.channel === 'macPermissions:focusTarget'), {
    channel: 'macPermissions:focusTarget',
    payload: { targetId: 'safari', request: true },
  });
  sent.length = 0;
  api.show({ targetId: 'not-a-browser', request: true });
  assert.equal(sent.some((entry) => entry.channel === 'macPermissions:focusTarget'), false);
});

test('listMacWindows parses window output or reports a blocked System Events request', async () => {
  // Successful parse
  const mockStdout = 'Finder:::Desktop:::0:::0:::1920:::1080\nTerminal:::zsh:::100:::120:::800:::500\n';
  const mockExecOk = (_cmd, _args, _opts, cb) => cb(null, mockStdout);

  const resOk = await listMacWindows({ exec: mockExecOk, platform: 'darwin' });
  assert.equal(resOk.ok, true);
  assert.equal(resOk.windows.length, 2);
  assert.equal(resOk.windows[0].app, 'Finder');
  assert.equal(resOk.windows[0].w, 1920);
  assert.equal(resOk.windows[1].app, 'Terminal');
  assert.equal(resOk.windows[1].title, 'zsh');

  // The front application is metadata, not a window; the window count stays exact.
  const mockStdoutWithFront = 'FRONT:::TextEdit\n' + mockStdout;
  const resFront = await listMacWindows({ exec: (_cmd, _args, _opts, cb) => cb(null, mockStdoutWithFront), platform: 'darwin' });
  assert.equal(resFront.frontApp, 'TextEdit');
  assert.equal(resFront.windows.length, 2);

  // Permission error (-1743)
  const mockExecDenied = (_cmd, _args, _opts, cb) => cb(new Error('execution error: -1743: Not permitted'));
  const resDenied = await listMacWindows({ exec: mockExecDenied, platform: 'darwin' });
  assert.equal(resDenied.ok, false);
  assert.equal(resDenied.permissionNeeded, 'automation');

  // Unsupported platform
  const resWin = await listMacWindows({ platform: 'win32' });
  assert.equal(resWin.ok, false);
  assert.equal(resWin.reason, 'unsupported');
});

test('moveMacWindow and focusMacWindow safely handle window operations', async () => {
  let executedScript = '';
  const mockExec = (_cmd, args, _opts, cb) => {
    executedScript = args[1];
    cb(null, '');
  };

  const moveRes = await moveMacWindow({ appName: 'Notes', windowIndex: 1, x: 250, y: 300, exec: mockExec, platform: 'darwin' });
  assert.equal(moveRes.ok, true);
  assert.ok(executedScript.includes('set position of window 1 to {250, 300}'));

  const focusRes = await focusMacWindow({ appName: 'Notes', exec: mockExec, platform: 'darwin' });
  assert.equal(focusRes.ok, true);
  assert.ok(executedScript.includes('tell application "Notes" to activate'));

  // Error when missing appName
  assert.equal((await moveMacWindow({ platform: 'darwin' })).ok, false);
});

