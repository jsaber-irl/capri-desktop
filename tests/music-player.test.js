'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createMusicPlayer } = require('../src/main/music-player');

test('closing the mini-player IPC closes its owned window without stopping playback', () => {
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => handlers.set(name, fn) };
  class FakeWindow extends EventEmitter {
    constructor() {
      super(); this.dead = false; this.webContents = { mainFrame: {}, send() {}, on() {}, once() {} };
      FakeWindow.last = this;
    }
    isDestroyed() { return this.dead; }
    removeMenu() {}
    loadURL() {}
    close() { this.dead = true; this.emit('closed'); }
  }
  let stopped = false;
  const player = createMusicPlayer({ BrowserWindow: FakeWindow, ipcMain, preload: '', protocolUrl: 'capri://music', lang: () => 'fr', playTrack: () => {}, media: ({ action }) => { if (action === 'stop') stopped = true; }, listMedia: () => [] });
  player.show();
  const window = player.isOpen();
  assert.equal(window, true);
  const close = handlers.get('music-player:close');
  assert.deepEqual(close({ sender: {} }), { ok: false, error: 'Accès refusé.' });
  assert.equal(player.isOpen(), true, 'another WebContents cannot close the mini-player');
  const result = close({ sender: FakeWindow.last.webContents, senderFrame: {} });
  assert.deepEqual(result, { ok: true });
  assert.equal(player.isOpen(), false);
  assert.equal(stopped, false);
});

test('chat playback waits for the renderer audio-play acknowledgement and dispatches a catalog ID as a user gesture', async () => {
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => handlers.set(name, fn) };
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.dead = false;
      this.webContents = {
        id: 12,
        mainFrame: {},
        // Electron may still report a transient loading state after the renderer
        // itself has signalled that its audio and IPC listeners are ready.
        isLoading: () => true,
        send() {},
        on() {},
        once: (event, callback) => { this.webContentsHandlers ||= {}; this.webContentsHandlers[event] = callback; },
        executeJavaScript: async (script, userGesture) => {
          this.dispatchCount = (this.dispatchCount || 0) + 1;
          this.dispatch = { script, userGesture };
        },
      };
      FakeWindow.last = this;
    }
    isDestroyed() { return this.dead; }
    removeMenu() {}
    loadURL() {}
    show() {}
    focus() {}
    close() { this.dead = true; this.emit('closed'); }
  }
  const player = createMusicPlayer({ BrowserWindow: FakeWindow, ipcMain, preload: '', protocolUrl: 'capri://app/src/renderer/music-player.html', lang: () => 'fr', playTrack: () => {}, media: async () => ({ ok: true }), listMedia: async () => [] });
  const playback = player.playLocal('this-fffire');
  const window = FakeWindow.last;
  const ownedEvent = { sender: window.webContents, senderFrame: window.webContents.mainFrame };

  assert.deepEqual(await handlers.get('music-player:ready')(ownedEvent, { ok: true }), { ok: true });
  await new Promise((resolve) => setImmediate(resolve));
  window.webContentsHandlers['did-finish-load']();
  assert.equal(window.dispatchCount, 1, 'ready and did-finish-load must not dispatch the same song twice');
  assert.ok(window.dispatch?.script.includes('"id":"this-fffire"'));
  assert.equal(window.dispatch.userGesture, true);

  const detail = JSON.parse(window.dispatch.script.match(/detail: (\{.*\}) \}\)\);/u)[1]);
  assert.deepEqual(await handlers.get('music-player:play-local-result')(ownedEvent, {
    id: detail.id, requestId: detail.requestId, ok: true,
  }), { ok: true });
  assert.deepEqual(await playback, { ok: true, title: 'This Fffire' });
});

test('a failed renderer playback acknowledgement is never reported as success', async () => {
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => handlers.set(name, fn) };
  class FakeWindow extends EventEmitter {
    constructor() {
      super(); this.dead = false;
      this.webContents = {
        mainFrame: {}, isLoading: () => true, send() {}, on() {}, once() {},
        executeJavaScript: async (script) => { this.script = script; },
      };
      FakeWindow.last = this;
    }
    isDestroyed() { return this.dead; }
    removeMenu() {}
    loadURL() {}
    show() {}
    focus() {}
    close() { this.dead = true; this.emit('closed'); }
  }
  const player = createMusicPlayer({ BrowserWindow: FakeWindow, ipcMain, preload: '', protocolUrl: 'capri://app/src/renderer/music-player.html', lang: () => 'fr', playTrack: () => {}, media: async () => ({ ok: true }), listMedia: async () => [] });
  const playback = player.playLocal('this-fffire');
  const window = FakeWindow.last;
  const ownedEvent = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  await handlers.get('music-player:ready')(ownedEvent, { ok: true });
  await new Promise((resolve) => setImmediate(resolve));
  const detail = JSON.parse(window.script.match(/detail: (\{.*\}) \}\)\);/u)[1]);
  assert.deepEqual(await handlers.get('music-player:play-local-result')(ownedEvent, {
    id: detail.id, requestId: detail.requestId, ok: false, error: 'Lecture impossible : NotSupportedError',
  }), { ok: true });
  assert.deepEqual(await playback, { ok: false, error: 'Lecture impossible : NotSupportedError' });
});

test('the player opens big, stores likes and loop, docks inside the work area, minimizes and resizes', async () => {
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => handlers.set(name, fn) };
  const created = [];
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options; this.dead = false; this.minimized = false;
      this.bounds = { x: 100, y: 200, width: options.width, height: options.height };
      this.webContents = { id: 3, mainFrame: {}, send() {}, on() {}, once() {} };
      created.push(this);
    }
    isDestroyed() { return this.dead; }
    removeMenu() {}
    loadURL() {}
    show() {}
    focus() {}
    minimize() { this.minimized = true; }
    getBounds() { return { ...this.bounds }; }
    setBounds(next) { this.bounds = { ...next }; }
    close() { this.dead = true; this.emit('closed'); }
  }
  let prefs = { loop: false, liked: ['local:this-fffire'] };
  const player = createMusicPlayer({
    BrowserWindow: FakeWindow, ipcMain, preload: '', protocolUrl: 'capri://music', playTrack: () => {}, media: async () => ({ ok: true }), listMedia: async () => [],
    getPreferences: () => prefs,
    setPreferences: (patch) => { prefs = { ...prefs, ...patch }; },
    screen: {
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
    },
  });
  player.show();
  const window = created[0];
  assert.equal(window.options.resizable, false, 'the card has exactly one size');
  assert.equal(window.options.minimizable, true, 'the window button may put it in the Dock');
  assert.equal(window.options.width, 600);
  assert.equal(window.options.height, 400);
  const owner = { sender: window.webContents, senderFrame: window.webContents.mainFrame };

  assert.deepEqual(handlers.get('music-player:prefs')(owner), { ok: true, loop: false, liked: ['local:this-fffire'] });
  assert.deepEqual(handlers.get('music-player:prefs')({ sender: {} }), { ok: false, error: 'Accès refusé.' });
  const toggled = handlers.get('music-player:setPref')(owner, { loop: true, liked: ['local:this-fffire', 'spotify:song:artist'] });
  assert.equal(toggled.ok, true);
  assert.equal(toggled.loop, true);
  assert.deepEqual(prefs.liked, ['local:this-fffire', 'spotify:song:artist']);
  assert.equal(handlers.get('music-player:setPref')(owner, { arbitrary: true }).ok, false);

  const docked = handlers.get('music-player:dock')(owner);
  assert.equal(docked.ok, true);
  assert.equal(docked.bounds.x, 420);
  assert.equal(docked.bounds.y, 25 + 875 - 400 - 24);

  // Grabbing the card moves the window, which always keeps a visible part on the screen.
  const moved = handlers.get('music-player:move')(owner, { x: 120, y: 90 });
  assert.equal(moved.ok, true);
  assert.deepEqual({ x: moved.bounds.x, y: moved.bounds.y }, { x: 120, y: 90 });
  assert.deepEqual({ width: moved.bounds.width, height: moved.bounds.height }, { width: 600, height: 400 });
  assert.deepEqual(handlers.get('music-player:move')({ sender: {} }), { ok: false, error: 'Accès refusé.' });
  assert.deepEqual(handlers.get('music-player:move')(owner, { x: 'left' }), { ok: false, error: 'Position invalide.' });

  // The window button really minimizes the card; another WebContents cannot ask for it.
  assert.deepEqual(handlers.get('music-player:minimize')({ sender: {} }), { ok: false, error: 'Accès refusé.' });
  assert.deepEqual(handlers.get('music-player:minimize')(owner), { ok: true });
  assert.equal(window.minimized, true);

  // There is no resize request at all: the window has one size, and nothing can change it.
  assert.equal(handlers.has('music-player:resize'), false);

  // Reopening gives the same card: no size is stored, because none can change.
  player.close();
  const reopened = createMusicPlayer({
    BrowserWindow: FakeWindow, ipcMain, preload: '', protocolUrl: 'capri://music', playTrack: () => {}, media: async () => ({ ok: true }), listMedia: async () => [],
  });
  reopened.show();
  assert.deepEqual(
    { width: created.at(-1).options.width, height: created.at(-1).options.height },
    { width: 600, height: 400 },
  );
  assert.equal(created.at(-1).options.resizable, false);
});

test('an active music mode is included in the player catalog and can receive a real play acknowledgement', async () => {
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => handlers.set(name, fn) };
  class FakeWindow extends EventEmitter {
    constructor() {
      super(); this.dead = false;
      this.webContents = {
        mainFrame: {}, send() {}, on() {}, once() {},
        executeJavaScript: async (script) => { this.script = script; },
      };
      FakeWindow.last = this;
    }
    isDestroyed() { return this.dead; }
    removeMenu() {}
    loadURL() {}
    show() {}
    focus() {}
    close() { this.dead = true; this.emit('closed'); }
  }
  const custom = { id: 'music-jazz__track-one', title: 'Side Street', src: 'capri://music/music-jazz__track-one', mode: 'Jazz' };
  const player = createMusicPlayer({
    BrowserWindow: FakeWindow, ipcMain, preload: '', protocolUrl: 'capri://app/src/renderer/music-player.html',
    playTrack: () => {}, media: async () => ({ ok: true }), listMedia: () => [], getLibrary: () => [custom],
  });
  player.show();
  const owner = () => ({ sender: FakeWindow.last.webContents, senderFrame: FakeWindow.last.webContents.mainFrame });
  const listed = handlers.get('music-player:library')(owner());
  assert.ok(listed.tracks.some((item) => item.id === custom.id && item.src === custom.src));
  const playback = player.playLocal(custom.id);
  await handlers.get('music-player:ready')(owner(), { ok: true });
  await new Promise((resolve) => setImmediate(resolve));
  const detail = JSON.parse(FakeWindow.last.script.match(/detail: (\{.*\}) \}\)\);/u)[1]);
  assert.equal(detail.id, custom.id);
  await handlers.get('music-player:play-local-result')(owner(), { ...detail, ok: true });
  assert.deepEqual(await playback, { ok: true, title: custom.title });
});
