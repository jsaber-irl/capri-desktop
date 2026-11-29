'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createBrowserMedia, musicTarget, cleanTabTitle,
} = require('../src/main/browser-media');
const { serviceName, createMusicController } = require('../src/main/music-control');

function fakeExec({ running = [], tabs = '', probe = '', probeError = null, controlOut = 'element' } = {}) {
  const scripts = [];
  const execFile = (file, args, options, callback) => {
    const done = typeof options === 'function' ? options : callback;
    const script = String(args?.[1] || '');
    if (file === 'pgrep') {
      const app = String(args?.[1] || '');
      if (running.includes(app)) { done(null, '4321\n', ''); return; }
      const error = new Error('no process');
      error.code = 1;
      done(error, '', '');
      return;
    }
    scripts.push(script);
    if (script.includes('¦')) { done(null, typeof tabs === 'function' ? tabs(script) : tabs, ''); return; }
    if (script.includes('mediaSession')) {
      if (probeError) { done(probeError, '', probeError.stderr || probeError.message); return; }
      done(null, typeof probe === 'function' ? probe(script) : probe, '');
      return;
    }
    done(null, controlOut, '');
  };
  return { execFile, scripts };
}

const rows = [
  '1¦1¦Accueil - Google Chrome¦https://www.google.com/',
  '1¦2¦Consume - Chase Atlantic - YouTube Music¦https://music.youtube.com/watch?v=abc',
].join('\n');

const probe = JSON.stringify({
  title: 'Consume (feat. Goon Des Garcons)',
  artist: 'Chase Atlantic',
  album: 'Beauty in Death',
  artwork: 'https://lh3.googleusercontent.com/art.jpg',
  playing: true,
  position: 61,
  duration: 211,
});

test('only the known music sites of a running browser become sessions', async () => {
  const { execFile, scripts } = fakeExec({ running: ['Google Chrome'], tabs: rows, probe });
  const media = createBrowserMedia({ platform: 'darwin', execFile });
  const sessions = await media.list();

  assert.equal(sessions.length, 1, 'the search page is never listed');
  const [session] = sessions;
  assert.equal(session.id, 'chrome:1:2');
  assert.equal(session.service, 'youtube');
  assert.equal(session.app, 'Google Chrome');
  assert.equal(session.mode, 'web');
  assert.equal(session.status, 'playing');
  assert.equal(session.title, 'Consume (feat. Goon Des Garcons)');
  assert.equal(session.artist, 'Chase Atlantic');
  assert.equal(session.artwork, 'https://lh3.googleusercontent.com/art.jpg');
  assert.equal(session.duration, 211);
  assert.equal(session.position, 61);
  assert.equal(session.canSeek, true);
  assert.equal(session.canRepeat, false);
  assert.equal(session.canControl, true);
  assert.equal(session.note, null);
  assert.match(scripts[0], /tell application "Google Chrome"/, 'the tab list is read from Chrome itself');
  assert.match(scripts.at(-1), /execute \(tab 2 of window 1\) javascript/, 'the probe runs in that exact tab');
});

test('a tab whose page refuses JavaScript stays listed, read-only, with the reason', async () => {
  const refused = new Error('osascript failed');
  refused.stderr = 'Executing JavaScript through AppleScript is turned off.';
  const { execFile } = fakeExec({ running: ['Google Chrome'], tabs: rows, probeError: refused });
  const media = createBrowserMedia({ platform: 'darwin', execFile });
  const [session] = await media.list();

  assert.equal(session.title, 'Consume - Chase Atlantic', 'the tab title is the fallback');
  assert.equal(session.status, 'paused');
  assert.equal(session.canControl, false);
  assert.equal(session.canSeek, false);
  assert.match(session.note, /JavaScript depuis les événements Apple/u);
});

test('Safari tabs are read with do JavaScript and controlled in their own tab', async () => {
  const { execFile, scripts } = fakeExec({
    running: ['Safari'],
    tabs: '1¦1¦Vienna - Billy Joel - YouTube Music¦https://music.youtube.com/watch?v=vienna',
    probe,
  });
  const media = createBrowserMedia({ platform: 'darwin', execFile });
  const [session] = await media.list();
  assert.equal(session.app, 'Safari');
  assert.equal(session.id, 'safari:1:1');
  assert.match(scripts[0], /tell application "Safari"/);
  assert.match(scripts.at(-1), /do JavaScript ".*" in tab 1 of window 1/);

  const played = await media.control(session, 'play');
  assert.deepEqual(played, { ok: true, mechanism: 'element' });
  assert.match(scripts.at(-1), /'play'/);
  await media.control(session, 'seek', 42);
  assert.match(scripts.at(-1), /currentTime = 42/);

  await assert.rejects(() => media.control(session, 'next'), /touches média/);
  await assert.rejects(() => media.control(session, 'repeat', true), /boucle/);
  await assert.rejects(() => media.control({ id: 'nope' }, 'play'), /Onglet musical inconnu/);
});

test('a refused command names the browser setting instead of failing silently', async () => {
  const refused = new Error('osascript failed');
  refused.stderr = 'Safari got an error: JavaScript from Apple Events is not allowed.';
  const { execFile } = fakeExec({
    running: ['Safari'],
    tabs: '1¦1¦Track - YouTube Music¦https://music.youtube.com/watch?v=1',
    probe: JSON.stringify({ title: 'Track', playing: false, duration: 200 }),
    controlOut: '',
  });
  const media = createBrowserMedia({ platform: 'darwin', execFile });
  const [session] = await media.list();

  const failing = createBrowserMedia({
    platform: 'darwin',
    execFile: (file, args, options, callback) => {
      if (file === 'pgrep') { callback(null, '1\n', ''); return; }
      callback(refused, '', refused.stderr);
    },
  });
  await assert.rejects(() => failing.control(session, 'pause'), /JavaScript depuis les événements Apple/u);
});

test('the browser adapter plugs into the shared controller and browsers that are closed are never asked', async () => {
  const { execFile, scripts } = fakeExec({ running: [], tabs: rows, probe });
  const media = createBrowserMedia({ platform: 'darwin', execFile });
  assert.deepEqual(await media.list(), []);
  assert.equal(scripts.length, 0, 'a closed browser is skipped after its process check');

  const { execFile: open } = fakeExec({ running: ['Google Chrome'], tabs: rows, probe });
  const control = createMusicController({ platform: 'darwin', adapters: [createBrowserMedia({ platform: 'darwin', execFile: open })] });
  const listed = await control.list();
  assert.equal(listed.sessions.length, 1);
  assert.equal(listed.sessions[0].adapter, 'browser-media');
  assert.equal(listed.sessions[0].canControl, true);

  const paused = await control.command({ action: 'pause', service: 'youtube' });
  assert.equal(paused.ok, true);
  assert.equal(paused.status, 'paused');
});

test('music site detection and tab titles stay narrow', () => {
  assert.equal(musicTarget('https://music.youtube.com/watch?v=1').service, 'youtube');
  assert.equal(musicTarget('https://www.youtube.com/watch?v=1').service, 'youtube');
  assert.equal(musicTarget('https://www.youtube.com/'), null);
  assert.equal(musicTarget('https://open.spotify.com/track/1').service, 'spotify');
  assert.equal(musicTarget('https://www.deezer.com/fr/track/1').service, 'deezer');
  assert.equal(musicTarget('https://soundcloud.com/artist/track').service, 'soundcloud');
  assert.equal(musicTarget('https://music.apple.com/fr/album/1').service, 'apple');
  assert.equal(musicTarget('https://listen.tidal.com/album/1').service, 'tidal');
  assert.equal(musicTarget('https://example.com/watch?v=1'), null);
  assert.equal(musicTarget('file:///tmp/song.html'), null);
  assert.equal(cleanTabTitle('Consume - Chase Atlantic - YouTube Music'), 'Consume - Chase Atlantic');
  assert.equal(serviceName('soundcloud'), 'soundcloud');
  assert.equal(serviceName('tidal'), 'tidal');
  assert.equal(cleanTabTitle(undefined), '');
});
