'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'music-player.html'), 'utf8');
const playerCss = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'music-player.css'), 'utf8');
const playerScript = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'music-player.js'), 'utf8');
const windowSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'music-player.js'), 'utf8');
const library = require('../src/renderer/music-library');

const songsDirectory = path.join(__dirname, '..', 'assets', 'songs');

test('bundled music library lists each requested track once with an existing local MP3', () => {
  const expected = [
    'I Really Want to Stay at Your House',
    "Who's Ready for Tomorrow",
    'This Fffire',
    'In Love with Myself',
    'High Forever',
  ];
  const expectedArtists = [
    'Rosa Walton, Hallie Coggins',
    'RAT BOY & IBDY',
    'Franz Ferdinand',
    'Petite Meller, Kalman Chodakiewitz, Eli Shiffman',
    'Petite Meller, Marion Hoffstadt',
  ];
  assert.deepEqual(library.map((song) => song.title), expected);
  assert.deepEqual(library.map((song) => song.artist), expectedArtists);
  assert.equal(new Set(library.map((song) => song.file.toLowerCase())).size, expected.length);
  for (const song of library) {
    const file = path.join(songsDirectory, song.file);
    assert.ok(fs.statSync(file).size > 0, `${song.file} exists and is non-empty`);
    assert.match(song.src, /^capri:\/\/app\/assets\/songs\//);
    assert.equal(path.extname(song.file), '.mp3');
    assert.equal(song.album, null);
    assert.equal(song.artwork, null);
  }
});

test('the player has one fixed size, keeps Capri above the card and carries the two window buttons', () => {
  // The window itself: one size, and nothing that could change it.
  assert.match(windowSource, /const WINDOW_SIZE = Object\.freeze\(\{ width: 600, height: 400 \}\)/u);
  assert.match(windowSource, /resizable:\s*false/u);
  assert.doesNotMatch(windowSource, /MIN_WINDOW_SIZE/u);
  assert.doesNotMatch(windowSource, /music-player:resize/u);
  assert.match(windowSource, /music-player:minimize/u);
  assert.match(windowSource, /music-player:move/u);

  // Capri is drawn above the card, whose left area she overlaps.
  assert.match(playerCss, /\.capri\s*\{[^}]*z-index:\s*3;/u);
  assert.match(playerCss, /\.player\s*\{[^}]*z-index:\s*1;/u);

  // Neither the three move lines nor the old dock glyph: the card's own edges size it.
  assert.doesNotMatch(playerCss, /\.grip/u);
  assert.doesNotMatch(html, /id="grip"/u);
  assert.doesNotMatch(html, /id="dock"/u);
  assert.doesNotMatch(html, /⤓/u);
  // No size grip at all: nothing can be pulled, in either direction.
  assert.doesNotMatch(html, /data-edge=/u);
  assert.doesNotMatch(html, /id="frame"/u);
  assert.doesNotMatch(playerCss, /\.rz\b/u);
  assert.doesNotMatch(playerCss, /cursor:\s*n[se]?-resize/u);

  // The card is the window's title bar: grabbing its background moves the player.
  assert.match(playerCss, /\.player\s*\{[^}]*-webkit-app-region:\s*no-drag;/u);
  assert.match(playerScript, /musicPlayerMove/u);
  assert.match(playerCss, /\.player__controls\s*\{[^}]*-webkit-app-region:\s*no-drag;/u);

  // The minimize button sits left of the close cross, like the buttons of a macOS window.
  assert.match(html, /id="minimize"[\s\S]{0,240}id="close"/u);

  // Every requested control is present: artwork, progress, loop, like, sources.
  assert.match(html, /id="art"[^>]*class="player__art"/u);
  assert.match(playerCss, /\.player__art\s*\{[^}]*width:\s*56px;/u);
  assert.match(html, /id="progress"[^>]*role="slider"/u);
  assert.match(html, /id="loop"/u);
  assert.match(html, /id="heart"/u);
  assert.match(html, /id="sources-external"/u);
  assert.match(html, /class="capri__figure"/u);
  assert.match(playerCss, /animation-play-state:\s*paused/u);
  assert.match(playerCss, /\.stage\.is-playing \.capri__figure \{ animation-play-state: running; \}/u);
});

test('the renderer plays bundled sounds, drives progress, loop, likes and the sounds list', async () => {
  class Element {
    constructor(tag = 'div', id = '') {
      this.tag = tag;
      this.id = id;
      this.children = [];
      this.listeners = {};
      this.attributes = {};
      this.textContent = '';
      this.className = '';
      this.disabled = false;
      this.hidden = false;
      this.paused = true;
      this.currentTime = 0;
      this.duration = 180;
      this.error = null;
      this.dataset = {};
      const classes = new Set();
      this.classList = {
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        contains: (name) => classes.has(name),
        toggle: (name, force) => {
          const on = force === undefined ? !classes.has(name) : Boolean(force);
          if (on) classes.add(name); else classes.delete(name);
          return on;
        },
      };
    }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    addEventListener(name, listener) { (this.listeners[name] ||= []).push(listener); }
    async click() { for (const listener of this.listeners.click || []) await listener({ preventDefault() {}, stopPropagation() {}, target: this }); }
    removeAttribute(name) { delete this.attributes[name]; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, width: 100, top: 0, height: 16 }; }
    load() {}
    async play() {
      this.playCount = (this.playCount || 0) + 1;
      this.paused = false;
      this.currentSrc = this.src;
      for (const listener of this.listeners.play || []) await listener();
      return undefined;
    }
    pause() {
      this.paused = true;
      for (const listener of this.listeners.pause || []) listener();
    }
  }

  const ids = [
    'stage', 'capri', 'title', 'artist', 'art', 'progress', 'fill', 'knob', 'current', 'duration', 'notice',
    'library-audio', 'sources', 'sources-capri', 'sources-external', 'toggle', 'heart', 'loop', 'library',
    'previous', 'next', 'close', 'minimize', 'card', 'sources-close', 'sources-refresh',
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, new Element('div', id)]));
  elements.sources.hidden = true;
  elements['library-audio'].duration = 180;

  const events = {};
  const acknowledgements = [];
  const savedPrefs = [];
  const moves = [];
  let minimized = 0;
  const prefs = { loop: false, liked: ['local:this-fffire'] };
  const host = {
    isDev: true,
    musicPlayerLibrary: async () => ({ ok: true, tracks: [...library, {
      id: 'music-jazz__track-one', title: 'Side Street', artist: 'Demo Artist', album: null,
      artwork: null, src: 'capri://music/music-jazz__track-one', mode: 'Jazz collection',
    }] }),
    musicPlayerReady: async (result) => ({ ok: result.ok }),
    musicPlayerSessions: async () => ({
      ok: true,
      sessions: [{
        id: 'spotify-native', service: 'spotify', app: 'Spotify', title: 'Running Up That Hill',
        artist: 'Kate Bush', album: null, status: 'playing', playing: true,
        duration: 300, position: 30, artwork: null, canSeek: true, canRepeat: false,
      }],
    }),
    musicPlayerMedia: async () => ({ ok: false, error: 'Aucun lecteur externe.' }),
    musicPlayerLocalResult: async (result) => { acknowledgements.push(result); return { ok: true }; },
    musicPlayerPrefs: async () => ({ ok: true, ...prefs }),
    musicPlayerSetPref: async (patch) => {
      savedPrefs.push(patch);
      if (typeof patch.loop === 'boolean') prefs.loop = patch.loop;
      if (Array.isArray(patch.liked)) prefs.liked = patch.liked;
      return { ok: true, ...prefs };
    },
    musicPlayerSeek: async () => ({ ok: true }),
    musicPlayerRepeat: async () => ({ ok: true }),
    musicPlayerMinimize: async () => { minimized += 1; return { ok: true }; },
    musicPlayerMove: async (position) => { moves.push({ ...position }); return { ok: true }; },
  };
  const documentVars = {};
  const document = {
    documentElement: { style: { setProperty: (name, value) => { documentVars[name] = value; } } },
    hidden: false,
    getElementById: (id) => elements[id] || null,
    addEventListener() {},
    createElement: (tag) => new Element(tag),
  };
  const window = {
    CapriMusicLibrary: library,
    host,
    innerWidth: 600,
    innerHeight: 400,
    screenX: 60,
    screenY: 40,
    addEventListener: (name, listener) => { events[name] = listener; },
  };
  const context = {
    window, document, console, Number, String, Math, Object, Array, Promise, Set, Boolean, JSON,
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
  };
  vm.runInNewContext(playerScript, context, { filename: 'music-player.js' });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  // The catalog: five bundled sounds plus the active music mode.
  const rowButtons = (container) => container.children
    .flatMap((row) => row.children || [])
    .filter((child) => child.tag === 'button');
  assert.equal(elements['sources-capri'].children.length, 6);
  assert.equal(rowButtons(elements['sources-capri']).length, 6);
  assert.ok(elements['sources-external'].children.length >= 1, 'the open Spotify session is listed');

  // The Spotify session is shown, and Spotify allows neither a Capri favourite nor repeat
  // here: both buttons are disabled rather than pretending.
  assert.equal(elements.heart.disabled, true, 'an external reader cannot be liked from Capri');
  assert.equal(elements.loop.disabled, true, 'this reader does not expose repeat');
  assert.match(elements.heart.getAttribute('aria-label'), /ne permet pas d’aimer/u);

  // The sounds panel opens from the library button.
  await elements.library.click();
  assert.equal(elements.sources.hidden, false);
  assert.equal(elements.library.getAttribute('aria-expanded'), 'true');

  // Playing a bundled sound from that list.
  const thisFffire = elements['sources-capri'].children[2];
  await thisFffire.children[1].click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(elements['library-audio'].playCount, 1);
  assert.match(elements['library-audio'].src, /This%20Fffire\.mp3$/u);
  assert.equal(elements.title.textContent, 'This Fffire');
  assert.equal(elements.artist.textContent, 'Franz Ferdinand');
  assert.equal(elements.heart.disabled, false, 'a Capri sound can be liked');
  assert.equal(elements.loop.disabled, false, 'a Capri sound can be repeated');
  assert.equal(elements.toggle.textContent, '❚❚');
  assert.equal(elements.stage.classList.contains('is-playing'), true, 'Capri dances only while a sound plays');

  // Pause and resume.
  await elements.toggle.click();
  assert.equal(elements['library-audio'].paused, true);
  assert.equal(elements.stage.classList.contains('is-playing'), false);
  await elements.toggle.click();
  assert.equal(elements.stage.classList.contains('is-playing'), true);

  // The like is already stored for this sound: clicking removes it and persists the change.
  assert.equal(elements.heart.classList.contains('is-liked'), true);
  await elements.heart.click();
  assert.deepEqual([...savedPrefs.at(-1).liked], []);
  assert.equal(elements.heart.classList.contains('is-liked'), false);

  // Loop is persisted and restarts the sound at its end.
  await elements.loop.click();
  assert.equal(savedPrefs.at(-1).loop, true);
  assert.equal(elements.loop.getAttribute('aria-pressed'), 'true');
  const playsBeforeLoop = elements['library-audio'].playCount;
  for (const listener of elements['library-audio'].listeners.ended || []) await listener();
  assert.equal(elements['library-audio'].currentTime, 0);
  assert.equal(elements['library-audio'].playCount, playsBeforeLoop + 1);

  // Dragging the progress bar moves the local audio.
  elements['library-audio'].duration = 200;
  for (const listener of elements.progress.listeners.pointerdown || []) listener({ clientX: 50, pointerId: 1 });
  for (const listener of elements.progress.listeners.pointerup || []) await listener({ clientX: 50, pointerId: 1 });
  assert.equal(elements['library-audio'].currentTime, 100);
  assert.equal(documentVars['--progress'], '50.00%');

  // The window button asks the main process to tuck the card into the Dock.
  await elements.minimize.click();
  assert.equal(minimized, 1);

  // Grabbing the card's background moves the window.
  for (const listener of elements.card.listeners.pointerdown || []) {
    listener({ target: {}, screenX: 200, screenY: 120, pointerId: 2, button: 0, preventDefault() {} });
  }
  for (const listener of elements.card.listeners.pointermove || []) listener({ screenX: 250, screenY: 150 });
  for (const listener of elements.card.listeners.pointerup || []) listener({ screenX: 250, screenY: 150 });
  assert.deepEqual(moves.at(-1), { x: 110, y: 70 });

  // A chat request still dispatches through the trusted event and is acknowledged.
  await events['capri:music-local-play']({ detail: { id: 'ready-for-tomorrow', requestId: 'request-9' } });
  assert.equal(elements.title.textContent, "Who's Ready for Tomorrow");
  const ack = acknowledgements.at(-1);
  assert.equal(ack.id, 'ready-for-tomorrow');
  assert.equal(ack.requestId, 'request-9');
  assert.equal(ack.ok, true);
  assert.equal(ack.error, '');
});
