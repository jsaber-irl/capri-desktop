'use strict';

// Fixture-based tests for the metadata every reader shares. They use the shapes the three web
// players really publish (tests/fixtures/music-probes); they do not replace opening Spotify,
// Deezer and YouTube Music in a real browser on each platform, which stays the only proof that a
// service is read correctly end to end.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { pickArtwork, parseProbe, readSeconds, readProbe } = require('../src/main/browser-media');
const { normalizeSession, parseSessionMetadata } = require('../src/main/music-control');
const { mediaCloseCapability, mediaBrowserKey } = require('../src/main/browser-tabs');
const { refusal } = require('../src/main/refusals');

const fixture = (name) => JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'music-probes', `${name}.json`), 'utf8'),
).probe;

const SERVICE_URLS = {
  spotify: 'https://open.spotify.com/track/1',
  deezer: 'https://www.deezer.com/fr/track/1',
  'youtube-music': 'https://music.youtube.com/watch?v=abc',
};
const SERVICE_NAMES = { spotify: 'spotify', deezer: 'deezer', 'youtube-music': 'youtube' };

test('each service fixture keeps its artwork, times and collection name', () => {
  const expected = {
    spotify: { artwork: '640x640', position: 61.24, duration: 213.4, playing: true, element: 'video' },
    deezer: { artwork: '500x500', position: 87, duration: 213, playing: false, element: 'audio' },
    'youtube-music': { artwork: '544x544', position: 61, duration: 211, playing: true, element: 'video' },
  };
  for (const [name, wants] of Object.entries(expected)) {
    const parsed = parseProbe(fixture(name), {
      service: SERVICE_NAMES[name], app: 'Google Chrome', tabTitle: 'ignored', url: SERVICE_URLS[name],
    });
    assert.equal(parsed.artworkSize, wants.artwork, `${name}: the largest published artwork is chosen`);
    assert.match(parsed.artwork, /^https:\/\//u, `${name}: the artwork is a real address`);
    assert.equal(parsed.position, wants.position, `${name}: the position is kept`);
    assert.equal(parsed.duration, wants.duration, `${name}: the duration is kept`);
    assert.equal(parsed.playing, wants.playing, `${name}: the playback state is the page's own`);
    assert.equal(parsed.element, wants.element, `${name}: the playing element is named`);
    assert.equal(parsed.readerKind, 'element', `${name}: the reader kind stays stable`);
    assert.equal(parsed.service, SERVICE_NAMES[name]);
    assert.equal(parsed.playlist, parsed.album, `${name}: the collection name is the album field`);
    assert.equal(parsed.collection, parsed.album);
    assert.ok(parsed.title.length > 0);
    assert.ok(parsed.artist.length > 0);
  }
});

test('an artwork list picks the largest size within bounds and never a broken source', () => {
  assert.deepEqual(
    pickArtwork([{ src: 'https://x/1.jpg', sizes: '60x60' }, { src: 'https://x/2.jpg', sizes: '512x512' }]),
    { src: 'https://x/2.jpg', size: '512x512' },
  );
  // All of them larger than the ceiling: the smallest of them is still better than nothing.
  assert.deepEqual(
    pickArtwork([{ src: 'https://x/4k.jpg', sizes: '3840x2160' }, { src: 'https://x/2k.jpg', sizes: '2048x2048' }]),
    { src: 'https://x/2k.jpg', size: '2048x2048' },
  );
  // A service that publishes no size at all: the last entry is used.
  assert.deepEqual(pickArtwork([{ src: 'https://x/a.jpg' }]), { src: 'https://x/a.jpg', size: '' });
  assert.equal(pickArtwork([{ src: 'javascript:alert(1)', sizes: '64x64' }]), null);
  assert.equal(pickArtwork([{ src: 'file:///etc/passwd', sizes: '64x64' }]), null);
  assert.equal(pickArtwork([]), null);
  assert.equal(pickArtwork(undefined), null);
  // The oldest probe shape carried one address as a plain string.
  assert.deepEqual(pickArtwork('https://x/old.jpg'), { src: 'https://x/old.jpg', size: '' });
});

test('times are clamped and NaN-safe instead of reaching the player', () => {
  assert.equal(readSeconds(0), 0);
  assert.equal(readSeconds('42.5'), 42.5);
  assert.equal(readSeconds(Number.NaN), null);
  assert.equal(readSeconds(Infinity), null);
  assert.equal(readSeconds(-3), null);
  assert.equal(readSeconds(null), null);
  assert.equal(readSeconds(''), null);
  assert.equal(readSeconds(25 * 60 * 60), null, 'a day-long position is a broken page');

  const stale = parseProbe({ title: 'Track', duration: 200, position: 900, playing: true });
  assert.equal(stale.position, 200, 'a position past the end is clamped to the track');
  const unknown = parseProbe({ title: 'Track', duration: Number.NaN, position: 12, playing: true });
  assert.equal(unknown.duration, null);
  assert.equal(unknown.position, 12, 'without a duration the position is kept as read');
  const negative = parseProbe({ title: 'Track', duration: 200, position: -1 });
  assert.equal(negative.position, null);
});

test('a probe that cannot be read is nothing, not a broken session', () => {
  assert.equal(readProbe(''), null);
  assert.equal(readProbe('{not json'), null);
  assert.equal(readProbe('"a string"'), null);

  const empty = parseProbe('', { service: 'spotify', tabTitle: 'Consume - Chase Atlantic - Spotify' });
  assert.equal(empty.title, 'Consume - Chase Atlantic', 'the tab title is the fallback');
  assert.equal(empty.artist, null);
  assert.equal(empty.artwork, null);
  assert.equal(empty.position, null);
  assert.equal(empty.duration, null);
  assert.equal(empty.playing, false);
  assert.equal(empty.readerKind, 'tab');

  // Media Session playbackState is used when the element itself says nothing.
  assert.equal(parseProbe({ playbackState: 'playing' }).playing, true);
  assert.equal(parseProbe({ playbackState: 'paused' }).playing, false);
});

test('the shared parse step keeps playlist, artwork and times consistent for every adapter', () => {
  const parsed = parseSessionMetadata({
    title: '  Track  ',
    artist: 'Artist',
    album: 'Album',
    artwork: 'https://cdn.example/art.jpg',
    artworkSize: '640x640',
    duration: 200,
    position: 500,
    readerKind: 'element',
  });
  assert.equal(parsed.title, 'Track');
  assert.equal(parsed.playlist, 'Album', 'the album is the playlist when the service reports one field');
  assert.equal(parsed.collection, 'Album');
  assert.equal(parsed.position, 200, 'the position never passes the track');
  assert.equal(parsed.artworkSize, '640x640');
  assert.equal(parsed.readerKind, 'element');

  const explicit = parseSessionMetadata({ playlist: 'Night Drive', album: 'Album' });
  assert.equal(explicit.playlist, 'Night Drive');
  assert.equal(explicit.collection, 'Night Drive');

  // A desktop reader can point at a local file for its artwork; a page can never do that.
  assert.equal(parseSessionMetadata({ artwork: 'file:///tmp/cover.png' }).artwork, 'file:///tmp/cover.png');
  const refused = parseSessionMetadata({ artwork: 'javascript:alert(1)', duration: -1, position: -1 });
  assert.equal(refused.artwork, null);
  assert.equal(refused.duration, null);
  assert.equal(refused.position, null);
  assert.equal(refused.readerKind, null);
});

test('a web session is closeable only where a verifiable media adapter exists', () => {
  const web = (app, url = 'https://music.youtube.com/watch?v=1') => ({ id: app, app, mode: 'web', url, title: 'Track', playing: true });

  const safari = normalizeSession(web('Safari'), 'browser-media', 'darwin');
  const brave = normalizeSession(web('Brave Browser'), 'browser-media', 'darwin');
  const vivaldi = normalizeSession(web('Vivaldi'), 'browser-media', 'darwin');
  assert.equal(safari.canClose, true);
  assert.equal(brave.canClose, true, 'Brave shares Chromium’s scripting dictionary');
  assert.equal(vivaldi.canClose, true);
  assert.match(safari.closeMechanism, /tab-list re-read/u, 'the mechanism names its verification');

  const linux = normalizeSession(web('Google Chrome'), 'browser-media', 'linux');
  assert.equal(linux.canClose, false);
  assert.equal(linux.closeCapability.reason, refusal('unsupported-platform', 'fr'));
  assert.match(linux.closeCapability.detail, /Linux/u);

  const windows = normalizeSession(web('Google Chrome'), 'browser-media', 'win32');
  assert.equal(windows.canClose, true);
  assert.match(windows.closeCapability.mechanism, /foreground tab/u);

  const native = normalizeSession({ id: 'spotify-native', app: 'Spotify', mode: 'native', title: 'Track', playing: true }, 'spotify-macos', 'darwin');
  assert.equal(native.canClose, false, 'a desktop application has no tab to close');
  assert.equal(native.playlist, null);
});

test('media browser identity is explicit, not a guess from a product name', () => {
  assert.equal(mediaBrowserKey('Brave Browser'), 'brave');
  assert.equal(mediaBrowserKey('Google Chrome'), 'chrome');
  assert.equal(mediaBrowserKey('Microsoft Edge'), 'edge');
  assert.equal(mediaBrowserKey('Vivaldi'), 'vivaldi');
  assert.equal(mediaBrowserKey('Safari'), 'safari');
  assert.equal(mediaBrowserKey('Firefox'), null);
  assert.equal(mediaBrowserKey(''), null);
  assert.equal(mediaCloseCapability('darwin', 'Firefox').available, false);
  assert.equal(mediaCloseCapability('win32', 'Brave Browser').available, false, 'no Windows helper for Brave tabs');
});
