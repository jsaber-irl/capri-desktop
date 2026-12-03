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

/* ------------------------------------------------------------ player document */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RENDERER = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'music-player.js'), 'utf8');
const MEMORY_KEY = 'capri.music.last';
const CATALOG = [
  { id: 'this-fffire', title: 'This Fffire', artist: 'Franz Ferdinand', src: 'capri://app/assets/songs/this-fffire.mp3' },
  { id: 'high-forever', title: 'High Forever', src: 'capri://app/assets/songs/high-forever.mp3' },
];
const flush = () => new Promise((resolve) => setImmediate(resolve));

function makeElement(id) {
  const element = {
    id,
    handlers: {},
    attributes: {},
    children: [],
    textContent: '',
    title: '',
    disabled: false,
    hidden: false,
    paused: true,
    currentTime: 0,
    duration: Number.NaN,
    src: '',
    currentSrc: '',
    error: null,
    plays: 0,
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    style: { setProperty() {} },
    addEventListener(name, callback) { (element.handlers[name] ||= []).push(callback); },
    removeEventListener() {},
    setAttribute(name, value) { element.attributes[name] = String(value); },
    getAttribute(name) { return Object.hasOwn(element.attributes, name) ? element.attributes[name] : null; },
    removeAttribute(name) { delete element.attributes[name]; },
    append(...nodes) { element.children.push(...nodes); },
    replaceChildren(...nodes) { element.children = [...nodes]; },
    getBoundingClientRect() { return { left: 0, width: 100 }; },
    setPointerCapture() {},
    closest() { return null; },
    play() { element.plays += 1; element.paused = false; return Promise.resolve(); },
    pause() { element.paused = true; },
    load() {},
  };
  return element;
}

// A player document in a throwaway context: the same script the window runs, a fake DOM and a
// writable localStorage that records every write to the remembered-session record.
function openPlayer({ memory = null, sessions = [], catalog = CATALOG } = {}) {
  const elements = new Map();
  const document = {
    hidden: false,
    documentElement: { style: { setProperty() {} } },
    getElementById(id) { if (!elements.has(id)) elements.set(id, makeElement(id)); return elements.get(id); },
    createElement(tag) { return makeElement(tag); },
    addEventListener() {},
  };
  const store = new Map();
  if (memory !== null) store.set(MEMORY_KEY, typeof memory === 'string' ? memory : JSON.stringify(memory));
  const writes = [];
  const playbackResults = [];
  const intervals = [];
  const windowHandlers = {};
  const clock = { now: 1_000_000 };
  const window = {
    __capriMusicPlayerInitialized: false,
    CapriMusicLibrary: catalog,
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { if (key === MEMORY_KEY) writes.push(String(value)); store.set(key, String(value)); },
      removeItem: (key) => store.delete(key),
    },
    screenX: 0,
    screenY: 0,
    host: {
      isDev: false,
      musicPlayerLibrary: async () => ({ ok: true, tracks: catalog }),
      musicPlayerReady: async () => ({ ok: true }),
      musicPlayerPrefs: async () => ({ ok: true, loop: false, liked: [] }),
      musicPlayerSessions: async () => ({ ok: true, sessions }),
      musicPlayerMedia: async () => ({ ok: true }),
      musicPlayerLocalResult: async (result) => { playbackResults.push(result); return { ok: true }; },
      musicPlayerClose: async () => ({ ok: true }),
    },
    addEventListener(name, callback) { (windowHandlers[name] ||= []).push(callback); },
    removeEventListener() {},
  };
  vm.runInNewContext(RENDERER, {
    window,
    document,
    console: { log() {}, error() {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: (callback) => { intervals.push(callback); return intervals.length; },
    clearInterval: () => {},
    Date: class FakeDate extends Date { static now() { return clock.now; } },
  }, { filename: 'music-player.js' });
  const audio = elements.get('library-audio');
  const player = {
    elements,
    audio,
    writes,
    store,
    playbackResults,
    clock,
    async play(id) {
      for (const handler of windowHandlers['capri:music-local-play'] || []) {
        await handler({ detail: { id, requestId: `rq-${id}` } });
      }
      await flush();
    },
    tick() { for (const callback of intervals) callback(); },
    lastRecord() { return writes.length ? JSON.parse(writes.at(-1)) : null; },
  };
  return player;
}

test('the mini-player remembers a bounded position while playing and stops writing once paused', async () => {
  const player = openPlayer();
  await flush();
  await flush();
  assert.deepEqual(player.writes, [], 'opening the card never writes a session record');

  await player.play('this-fffire');
  player.audio.duration = 215;
  player.audio.handlers.loadedmetadata[0]();
  player.audio.currentTime = 42.5;
  player.clock.now += 100;
  player.audio.handlers.timeupdate[0]();
  assert.equal(player.writes.length, 1);
  const record = player.lastRecord();
  assert.deepEqual(Object.keys(record).sort(), ['at', 'position', 'service', 'trackId', 'version']);
  assert.equal(record.version, 1);
  assert.equal(record.service, 'local');
  assert.equal(record.trackId, 'this-fffire');
  assert.equal(record.position, 42.5);
  assert.equal(record.at, player.clock.now);
  assert.doesNotMatch(player.writes[0], /This Fffire|Franz|capri:|assets/iu, 'no title, artist or path is stored');

  // timeupdate fires many times a second; the record is rewritten at most every five seconds.
  player.audio.handlers.timeupdate[0]();
  assert.equal(player.writes.length, 1);
  player.clock.now += 5000;
  player.audio.currentTime = 47;
  player.audio.handlers.timeupdate[0]();
  assert.equal(player.writes.length, 2);
  assert.equal(player.lastRecord().position, 47);

  // Pausing records the position the listener stopped on, once.
  player.audio.handlers.pause[0]();
  assert.equal(player.writes.length, 3);
  assert.equal(player.lastRecord().position, 47);

  // A paused player writes nothing more, however often the page ticks or the media reports.
  player.clock.now += 60000;
  player.audio.currentTime = 90;
  player.audio.handlers.timeupdate[0]();
  player.tick();
  await flush();
  assert.equal(player.writes.length, 3, 'nothing is written while the player is paused');
});

test('a corrupt or foreign remembered record is ignored instead of moving the playhead', async () => {
  const payloads = [
    '{not json',
    JSON.stringify({ version: 99, service: 'local', trackId: 'this-fffire', position: 40, at: 1 }),
    JSON.stringify({ version: 1, service: 'local', trackId: 'this-fffire', position: -20, at: 1 }),
    JSON.stringify({ version: 1, service: 'local', trackId: 'this-fffire', position: 999999, at: 1 }),
    JSON.stringify({ version: 1, service: '', trackId: 'this-fffire', position: 40, at: 1 }),
    '"just a string"',
    'null',
  ];
  for (const memory of payloads) {
    const player = openPlayer({ memory });
    await flush();
    await player.play('this-fffire');
    player.audio.duration = 215;
    player.audio.handlers.loadedmetadata[0]();
    assert.equal(player.audio.currentTime, 0, `${memory} must not move the playhead`);
    assert.equal(player.playbackResults.at(-1)?.ok, true, `${memory} must not break playback`);
  }
});

test('the remembered position resumes the same sound on an explicit play, never by itself', async () => {
  const player = openPlayer({ memory: { version: 1, service: 'local', trackId: 'this-fffire', position: 84.4, at: 10 } });
  await flush();
  await flush();
  assert.equal(player.audio.plays, 0, 'opening the card starts no playback');
  assert.equal(player.audio.src, '');

  await player.play('this-fffire');
  player.audio.duration = 215;
  player.audio.handlers.loadedmetadata[0]();
  assert.equal(player.audio.currentTime, 84.4);

  // Once resumed, later metadata updates never drag the playhead back.
  player.audio.currentTime = 120;
  player.audio.handlers.loadedmetadata[0]();
  assert.equal(player.audio.currentTime, 120);
});

test('a remembered position is offered for that one sound only, and a finished track restarts', async () => {
  const player = openPlayer({ memory: { version: 1, service: 'local', trackId: 'high-forever', position: 60, at: 5 } });
  await flush();
  await flush();
  player.elements.get('library').handlers.click[0]();
  const rows = player.elements.get('sources-capri').children;
  const rowFor = (title) => rows.find((row) => row.children[0].children[0].textContent === title);
  assert.match(rowFor('High Forever').children[0].children[1].textContent, /Reprendre à 1:00/u);
  assert.equal(rowFor('High Forever').children[1].textContent, 'Reprendre');
  assert.equal(rowFor('This Fffire').children[1].textContent, 'Lire');

  await player.play('this-fffire');
  player.audio.duration = 215;
  player.audio.handlers.loadedmetadata[0]();
  assert.equal(player.audio.currentTime, 0, 'another sound starts where it begins');

  // A completed track does not resume at its end the next time.
  player.audio.currentTime = 215;
  await player.audio.handlers.ended[0]();
  assert.equal(player.store.get(MEMORY_KEY)?.includes('"position":0'), true);
});

test('the service used last comes back when it is still listed, and nothing is started', async () => {
  const sessions = [
    { id: 'deezer-native', service: 'deezer', app: 'Deezer', title: 'Deezer track', status: 'paused', playing: false, position: 30, duration: 200 },
    { id: 'spotify-native', service: 'spotify', app: 'Spotify', title: 'Spotify track', status: 'playing', playing: true, position: 60, duration: 200 },
  ];
  const restored = openPlayer({ sessions, memory: { version: 1, service: 'deezer', trackId: '', position: 30, at: 7 } });
  await flush();
  await flush();
  assert.equal(restored.elements.get('title').textContent, 'Deezer track');
  assert.equal(restored.audio.plays, 0, 'restoring the service never starts a player');

  const fresh = openPlayer({ sessions });
  await flush();
  await flush();
  assert.equal(fresh.elements.get('title').textContent, 'Spotify track', 'without a record the playing player is shown');
});
