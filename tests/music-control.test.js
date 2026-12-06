'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMusicController, createPlatformAdapters, normalizeSession, serviceName } = require('../src/main/music-control');

const session = (id, service, playing, extra = {}) => ({ id, service, app: id, mode: id.includes('browser') ? 'web' : 'native', playing, title: 'Night Drive', artist: 'Capri', album: 'After Dark', ...extra });

test('the connected Spotify Web API hides the system duplicate and can be targeted by adapter', async () => {
  const calls = [];
  const controller = createMusicController({ adapters: [
    {
      name: 'spotify-web',
      list: async () => [session('spotify-web', 'spotify', true, { app: 'Spotify (API)', mode: 'native', canSeek: true, canRepeat: true })],
      control: async (target, action) => { calls.push([target.adapter, action]); return { ok: true }; },
    },
    {
      name: 'system',
      list: async () => [session('spotify-native', 'spotify', true)],
      control: async () => { calls.push(['system']); return { ok: true }; },
    },
  ] });
  const listed = await controller.list();
  assert.deepEqual(listed.sessions.map((entry) => entry.adapter), ['spotify-web']);
  const result = await controller.command({ action: 'pause', service: 'spotify', adapter: 'spotify-web' });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [['spotify-web', 'pause']]);
});

test('normalization preserves unavailable metadata as null and distinguishes stopped from paused', () => {
  const stopped = normalizeSession({ id: 'native', status: 'Stopped', duration: null, position: '', artwork: 'javascript:alert(1)' }, 'adapter', 'darwin');
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.playing, false);
  assert.equal(stopped.duration, null);
  assert.equal(stopped.position, null);
  assert.equal(stopped.artwork, null);
  assert.equal(stopped.artist, null);
});

test('identifies YouTube Music from an explicit service URL and derives per-platform browser close capability', () => {
  assert.equal(serviceName('https://music.youtube.com/watch?v=1'), 'youtube');
  const win = normalizeSession({ id: 'chrome', app: 'Google Chrome', mode: 'web', url: 'https://music.youtube.com/watch?v=1' }, 'mock', 'win32');
  const macFirefox = normalizeSession({ id: 'Firefox', app: 'Firefox', mode: 'web', url: 'https://example.com' }, 'mock', 'darwin');
  const linux = normalizeSession({ id: 'chromium.instance-1', app: 'Chromium', mode: 'web', url: 'https://example.com' }, 'mock', 'linux');
  assert.equal(win.canClose, true);
  assert.equal(win.browserName, 'chrome');
  assert.equal(macFirefox.canClose, false);
  assert.equal(linux.canClose, false);
});

test('selects a single active player and dispatches playback actions to that adapter', async () => {
  const calls = [];
  const controller = createMusicController({ adapters: [{
    name: 'mock', list: async () => [session('spotify', 'spotify', true), session('deezer', 'deezer', false)],
    control: async (s, action) => { calls.push([s.id, action]); return { ok: true }; },
  }] });
  const result = await controller.command({ action: 'pause' });
  assert.equal(result.ok, true);
  await controller.command({ action: 'next', service: 'spotify' });
  await controller.command({ action: 'previous', service: 'spotify' });
  await controller.command({ action: 'toggle', service: 'spotify' });
  assert.deepEqual(calls, [['spotify', 'pause'], ['spotify', 'next'], ['spotify', 'previous'], ['spotify', 'pause']]);
});

test('honors an explicit service and refuses ambiguous active readers', async () => {
  let selected;
  const controller = createMusicController({ adapters: [{
    name: 'mock', list: async () => [session('spotify-native', 'spotify', true), session('deezer-web', 'deezer', true)],
    control: async (s, action) => { selected = [s.id, action]; return { ok: true }; },
  }] });
  assert.equal((await controller.command({ action: 'next' })).status, 'ambiguous');
  const targeted = await controller.command({ action: 'pause', service: 'deezer' });
  assert.equal(targeted.ok, true);
  assert.deepEqual(selected, ['deezer-web', 'pause']);
});

test('reports no player, unsupported volume, and adapter communication failures accurately', async () => {
  const absent = createMusicController({ adapters: [{ name: 'empty', list: async () => [], control: async () => ({ ok: true }) }] });
  assert.equal((await absent.command({ action: 'play' })).status, 'not_found');
  const noVolume = createMusicController({ adapters: [{ name: 'mock', list: async () => [session('browser', 'unknown', true)], control: async () => ({ ok: true }) }] });
  assert.equal((await noVolume.command({ action: 'volup' })).status, 'unsupported');
  const broken = createMusicController({ adapters: [{ name: 'mock', list: async () => [session('spotify', 'spotify', true)], control: async () => { throw new Error('device disconnected'); } }] });
  assert.equal((await broken.command({ action: 'next' })).status, 'error');
  let volumeSet;
  const withVolume = createMusicController({ adapters: [{ name: 'volume', list: async () => [session('spotify', 'spotify', true, { canVolume: true })], control: async (_s, action, value) => { volumeSet = [action, value]; return { ok: true }; } }] });
  assert.equal((await withVolume.command({ action: 'volume', volume: 65 })).ok, true);
  assert.deepEqual(volumeSet, ['volume', 65]);
});

test('does not infer Spotify or Deezer from a browser name alone', async () => {
  const controller = createMusicController({ adapters: [{
    name: 'mock', list: async () => [session('chrome.instance-1', 'unknown', true, { app: 'Chrome', mode: 'web' })],
    control: async () => ({ ok: true }),
  }] });
  const result = await controller.command({ action: 'pause', service: 'spotify' });
  assert.equal(result.status, 'service_unknown');
  assert.match(result.error, /ne révèle pas/i);
});

test('classifies denied macOS Apple Events as a permission error rather than a successful action', async () => {
  const controller = createMusicController({ adapters: [{
    name: 'mock', list: async () => [session('Spotify', 'spotify', true)],
    control: async () => { throw new Error('execution error: Not authorized to send Apple events (-1743)'); },
  }] });
  const result = await controller.command({ action: 'pause', service: 'spotify' });
  assert.equal(result.status, 'permission_required');
  assert.match(result.error, /Automatisation/);
});

test('uses the most recently active paused session when no reader is playing', async () => {
  let rows = [session('spotify', 'spotify', true), session('deezer', 'deezer', false)];
  let clock = 1;
  const picked = [];
  const controller = createMusicController({ now: () => clock++, adapters: [{
    name: 'mock', list: async () => rows, control: async (s, a) => { picked.push([s.id, a]); return { ok: true }; },
  }] });
  await controller.list();
  rows = [session('spotify', 'spotify', false), session('deezer', 'deezer', false)];
  await controller.command({ action: 'play' });
  assert.deepEqual(picked, [['spotify', 'play']]);
});

test('macOS Spotify adapter uses explicit AppleScript commands and reports its metadata', async () => {
  const calls = [];
  const execFile = (file, args, _options, callback) => {
    calls.push([file, args]);
    if (file === 'pgrep') return callback(null, '42', '');
    if (file === 'osascript' && args.includes('tell application "Spotify" to (player state as text) & "¦" & (name of current track) & "¦" & (artist of current track) & "¦" & (album of current track) & "¦" & (sound volume as text)')) {
      return callback(null, 'playing¦Track A¦Artist B¦Album C¦55', '');
    }
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'darwin', adapters: createPlatformAdapters('darwin', { execFile }) });
  const current = await controller.command({ action: 'current', service: 'spotify' });
  assert.equal(current.session.title, 'Track A');
  assert.equal(current.session.album, 'Album C');
  assert.equal(current.session.volume, 55);
  assert.equal((await controller.command({ action: 'next', service: 'spotify' })).ok, true);
  assert.ok(calls.some(([file, args]) => file === 'osascript' && args.includes('tell application "Spotify" to next track')));
});

test('macOS Apple Music adapter reports the playing track and never addresses a closed app', async () => {
  const calls = [];
  let open = false;
  const execFile = (file, args, _options, callback) => {
    calls.push([file, args]);
    if (file === 'pgrep') return open ? callback(null, '42', '') : callback(Object.assign(new Error('none'), { code: 1 }));
    if (file === 'osascript') return callback(null, 'playing¦Song M¦Artist M¦Album M¦201.4¦12.2', '');
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'darwin', adapters: createPlatformAdapters('darwin', { execFile }) });
  const closed = await controller.list();
  assert.equal(closed.sessions.length, 0);
  assert.equal(calls.filter(([file, args]) => file === 'osascript' && args.some((arg) => String(arg).includes('tell application "Music"'))).length, 0, 'a closed Music app receives no Apple Event');

  open = true;
  const current = await controller.command({ action: 'current', service: 'apple' });
  assert.equal(current.ok, true);
  assert.equal(current.session.title, 'Song M');
  assert.equal(current.session.artist, 'Artist M');
  assert.equal(current.session.duration, 201.4);
  assert.equal(current.session.position, 12.2);
  assert.equal(current.session.canSeek, true);
  assert.equal(current.session.canRepeat, true);
  assert.equal((await controller.command({ action: 'next', service: 'apple' })).ok, true);
  assert.ok(calls.some(([file, args]) => file === 'osascript' && args.includes('tell application "Music" to next track')));
});

test('seek and repeat are dispatched only to adapters that advertise them', async () => {
  const calls = [];
  const controller = createMusicController({ adapters: [{
    name: 'mock',
    list: async () => [session('spotify', 'spotify', true, { canSeek: true, canRepeat: true }), session('deezer', 'deezer', true, { canSeek: false, canRepeat: false })],
    control: async (s, action, value) => { calls.push([s.id, action, value]); return { ok: true }; },
  }] });
  const sought = await controller.command({ action: 'seek', service: 'spotify', position: 42.5 });
  assert.equal(sought.ok, true);
  assert.equal(sought.position, 42.5);
  const repeated = await controller.command({ action: 'repeat', service: 'spotify', position: true });
  assert.equal(repeated.repeat, true);
  assert.deepEqual(calls, [['spotify', 'seek', 42.5], ['spotify', 'repeat', true]]);
  assert.equal((await controller.command({ action: 'seek', service: 'deezer', position: 10 })).status, 'unsupported');
  assert.equal((await controller.command({ action: 'repeat', service: 'deezer', position: true })).status, 'unsupported');
  assert.equal((await controller.command({ action: 'seek', service: 'spotify', position: -1 })).status, 'invalid_value');
});

test('macOS Deezer adapter detects track and playlist metadata', async () => {
  const execFile = (file, args, _options, callback) => {
    if (file === 'pgrep') return callback(null, '42', '');
    if (file === 'osascript') return callback(null, 'playing¦Track D¦Artist D¦Album D¦My Playlist', '');
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'darwin', adapters: createPlatformAdapters('darwin', { execFile }) });
  const current = await controller.command({ action: 'current', service: 'deezer' });
  assert.equal(current.session.title, 'Track D');
  assert.equal(current.session.playlist, 'My Playlist');
  assert.equal((await controller.command({ action: 'next', service: 'deezer' })).ok, true);
});

test('a Deezer without a scripting dictionary names the cause instead of a syntax error', async () => {
  const execFile = (file, _args, _options, callback) => {
    if (file === 'pgrep') return callback(null, '42', '');
    const failure = new Error('osascript failed');
    failure.stderr = '0:42: execution error: Expected end of line but found identifier. (-2741)';
    return callback(failure, '', failure.stderr);
  };
  const controller = createMusicController({ platform: 'darwin', adapters: createPlatformAdapters('darwin', { execFile }) });
  const result = await controller.command({ action: 'current', service: 'deezer' });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'unavailable');
  const deezerError = result.errors.find((entry) => entry.adapter === 'deezer-macos');
  assert.match(deezerError.error, /aucun dictionnaire AppleScript/u);
});

test('Linux MPRIS adapter discovers a web session, classifies its service from its URL, and controls it by player id', async () => {
  const calls = [];
  const execFile = (file, args, _options, callback) => {
    calls.push([file, args]);
    if (args[0] === '--list-all') return callback(null, 'chrome.instance-4\n', '');
    if (args.includes('metadata')) return callback(null, 'Playing|Track A|Artist B|Album C|https://open.spotify.com/track/1|180000000|https://cdn.example/art.jpg|track-1|0.25|42000000', '');
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'linux', adapters: createPlatformAdapters('linux', { execFile }) });
  const result = await controller.command({ action: 'pause', service: 'spotify' });
  assert.equal(result.ok, true);
  assert.equal(result.session.mode, 'web');
  assert.equal(result.session.service, 'spotify');
  assert.equal(result.session.duration, 180);
  assert.equal(result.session.position, 42);
  assert.equal(result.session.artwork, 'https://cdn.example/art.jpg');
  assert.ok(calls.some(([file, args]) => file === 'playerctl' && args.includes('pause')));
});

test('Linux YouTube Music metadata refreshes after track and playback-state changes', async () => {
  let raw = 'Playing|First Track|First Artist|First Album|https://music.youtube.com/watch?v=1|180000000|https://img.example/1.jpg|track-1|0.25|42000000';
  const execFile = (_file, args, _options, callback) => {
    if (args[0] === '--list-all') return callback(null, 'chromium.instance-1\n', '');
    if (args.includes('metadata')) return callback(null, raw, '');
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'linux', adapters: createPlatformAdapters('linux', { execFile }) });
  const first = (await controller.list()).sessions[0];
  assert.equal(first.service, 'youtube');
  assert.equal(first.title, 'First Track');
  assert.equal(first.artist, 'First Artist');
  assert.equal(first.album, 'First Album');
  assert.equal(first.duration, 180);
  assert.equal(first.position, 42);
  assert.equal(first.artwork, 'https://img.example/1.jpg');
  assert.equal(first.playing, true);

  raw = 'Paused|Second Track|Second Artist|Second Album|https://music.youtube.com/watch?v=2|200000000||track-2|0.25|12000000';
  const second = (await controller.list()).sessions[0];
  assert.equal(second.title, 'Second Track');
  assert.equal(second.position, 12);
  assert.equal(second.artwork, null);
  assert.equal(second.status, 'paused');
  assert.equal(second.playing, false);
});

test('Windows GSMTC adapter scopes commands to the selected system session id', async () => {
  const calls = [];
  const execFile = (file, args, _options, callback) => {
    calls.push([file, args]);
    const isList = args.includes('list');
    callback(null, JSON.stringify(isList
      ? { ok: true, sessions: [{ id: 'Spotify.exe', app: 'Spotify.exe', title: 'Track A', artist: 'Artist B', album: 'Album C', status: 'Playing' }] }
      : { ok: true }), '');
  };
  const controller = createMusicController({ platform: 'win32', adapters: createPlatformAdapters('win32', { execFile }) });
  const result = await controller.command({ action: 'pause', service: 'spotify' });
  assert.equal(result.ok, true);
  const actionCall = calls.find(([, args]) => args.includes('pause'));
  assert.ok(actionCall[1].includes('Spotify.exe'));
});

test('macOS reads the system Now Playing session without a Spotify account', async () => {
  const calls = [];
  const stamp = Date.now() - 2000;
  const payload = JSON.stringify({ available: true, bundle: 'com.spotify.client', title: 'Track N', artist: 'Artist N', album: 'Album N', duration: 240, elapsed: 30, rate: 1, timestamp: stamp, artwork: '' });
  const execFile = (file, args, _options, callback) => {
    calls.push([file, args]);
    if (file === 'pgrep') return callback(Object.assign(new Error('none'), { code: 1 }), '', '');
    if (file === 'osascript' && args.includes('-l')) return callback(null, payload, '');
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'darwin', adapters: createPlatformAdapters('darwin', { execFile }) });
  const current = await controller.command({ action: 'current', service: 'spotify' });
  assert.equal(current.ok, true);
  assert.equal(current.session.adapter, 'now-playing');
  assert.equal(current.session.title, 'Track N');
  assert.equal(current.session.album, 'Album N');
  assert.equal(current.session.status, 'playing');
  assert.equal(current.session.duration, 240);
  assert.ok(current.session.position >= 32 && current.session.position <= 33, 'the system clock is projected forward from its own timestamp');
  assert.equal(current.session.canSeek, true);
  assert.equal((await controller.command({ action: 'next', service: 'spotify' })).ok, true);
  assert.ok(calls.some(([file, args]) => file === 'osascript' && args.includes('next')), 'a system command reaches MediaRemote');
});

test('a browser tab is left to its own probe, not duplicated by the system session', async () => {
  const payload = JSON.stringify({ available: true, bundle: 'com.google.Chrome', title: 'Tab song', artist: '', album: '', duration: 200, elapsed: 10, rate: 1, timestamp: Date.now(), artwork: '' });
  const execFile = (file, args, _options, callback) => {
    if (file === 'pgrep') return callback(Object.assign(new Error('none'), { code: 1 }), '', '');
    if (file === 'osascript' && args.includes('-l')) return callback(null, payload, '');
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'darwin', adapters: createPlatformAdapters('darwin', { execFile }) });
  const snapshot = await controller.list();
  assert.equal(snapshot.sessions.length, 0);
});

test('the system session hides an app-specific duplicate of the same player', async () => {
  const payload = JSON.stringify({ available: true, bundle: 'com.spotify.client', title: 'Track S', artist: 'A', album: 'B', duration: 200, elapsed: 10, rate: 1, timestamp: Date.now(), artwork: '' });
  const execFile = (file, args, _options, callback) => {
    if (file === 'pgrep') {
      if (args.includes('Spotify')) return callback(null, '42', '');
      return callback(Object.assign(new Error('none'), { code: 1 }), '', '');
    }
    if (file === 'osascript' && args.includes('-l')) return callback(null, payload, '');
    if (file === 'osascript' && args.includes('tell application "Spotify" to (player state as text) & "¦" & (name of current track) & "¦" & (artist of current track) & "¦" & (album of current track) & "¦" & (sound volume as text) & "¦" & (duration of current track) & "¦" & (player position as text)')) {
      return callback(null, 'playing¦Track S¦A¦B¦50¦200¦10', '');
    }
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'darwin', adapters: createPlatformAdapters('darwin', { execFile }) });
  const snapshot = await controller.list();
  const spotify = snapshot.sessions.filter((s) => s.service === 'spotify');
  assert.equal(spotify.length, 1);
  assert.equal(spotify[0].adapter, 'now-playing');
});

test('a system command is refused when another app took the sound', async () => {
  const calls = [];
  const read = (bundle) => JSON.stringify({ available: true, bundle, title: 'Track G', artist: 'A', album: 'B', duration: 200, elapsed: 10, rate: 1, timestamp: Date.now(), artwork: '' });
  let reads = 0;
  const execFile = (file, args, _options, callback) => {
    calls.push([file, args]);
    if (file === 'pgrep') return callback(Object.assign(new Error('none'), { code: 1 }), '', '');
    if (file === 'osascript' && args.includes('-l')) return callback(null, read(++reads === 1 ? 'com.spotify.client' : 'com.apple.Music'), '');
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'darwin', adapters: createPlatformAdapters('darwin', { execFile }) });
  const result = await controller.command({ action: 'pause', service: 'spotify' });
  assert.equal(result.ok, false);
  assert.match(result.error, /ne vient plus de/u);
  assert.equal(calls.filter(([file, args]) => file === 'osascript' && args.includes('pause')).length, 0, 'no command reaches the other app');
});

test('the system artwork is shrunk once per track instead of every read', async () => {
  const calls = [];
  const payload = JSON.stringify({ available: true, bundle: 'com.spotify.client', title: 'Track A', artist: 'A', album: 'B', duration: 200, elapsed: 10, rate: 1, timestamp: Date.now(), art: '123:456' });
  const execFile = (file, args, _options, callback) => {
    calls.push([file, args]);
    if (file === 'pgrep') return callback(Object.assign(new Error('none'), { code: 1 }), '', '');
    if (file === 'osascript' && args.includes('-l')) {
      if (String(args[3] || '').includes('base64EncodedStringWithOptions')) return callback(null, Buffer.from('fake-art').toString('base64'), '');
      return callback(null, payload, '');
    }
    if (file === 'sips') {
      require('node:fs').writeFileSync(args[args.indexOf('--out') + 1], Buffer.from('small'));
      return callback(null, '', '');
    }
    callback(null, '', '');
  };
  const controller = createMusicController({ platform: 'darwin', adapters: createPlatformAdapters('darwin', { execFile }) });
  const first = await controller.list();
  assert.equal(first.sessions[0].artwork, `data:image/jpeg;base64,${Buffer.from('small').toString('base64')}`);
  await controller.list();
  assert.equal(calls.filter(([file]) => file === 'sips').length, 1, 'one shrink per track, not one per read');
  assert.equal(calls.filter(([file, args]) => file === 'osascript' && args.includes('-l') && String(args[3] || '').includes('base64EncodedStringWithOptions')).length, 1, 'the full artwork is fetched once');
});
