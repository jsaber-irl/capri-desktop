'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLyrics } = require('../src/main/lyrics');

const response = (body, ok = true) => ({ ok, json: async () => body });

test('the exact record is read first, with the track title, artist, album and duration', async () => {
  const urls = [];
  const lyrics = createLyrics({
    fetchImpl: async (url) => {
      urls.push(url);
      return response({ plainLyrics: 'Verse one\nVerse two', syncedLyrics: '[00:01] Verse one' });
    },
  });
  const result = await lyrics.lookup({ title: 'Track', artist: 'Artist', album: 'Album', duration: 201.6 });
  assert.equal(result.ok, true);
  assert.equal(result.lyrics, 'Verse one\nVerse two');
  assert.equal(result.synced, false, 'the plain words win over the timed ones');
  assert.match(urls[0], /\/api\/get\?/);
  assert.match(urls[0], /track_name=Track/);
  assert.match(urls[0], /artist_name=Artist/);
  assert.match(urls[0], /album_name=Album/);
  assert.match(urls[0], /duration=202/);
});

test('a page reading that differs by a word still finds the same title through the search', async () => {
  const urls = [];
  const lyrics = createLyrics({
    fetchImpl: async (url) => {
      urls.push(url);
      return String(url).includes('/api/get') ? response({}, false) : response([{ trackName: 'Track', plainLyrics: 'Searched words' }]);
    },
  });
  const result = await lyrics.lookup({ title: 'Track (Remastered)', artist: 'Artist' });
  assert.equal(result.ok, true);
  assert.equal(result.lyrics, 'Searched words');
  assert.ok(urls.some((url) => url.includes('/api/search')));
});

test('no words, no answer or no title is reported instead of an empty panel', async () => {
  const none = createLyrics({ fetchImpl: async () => response({}, false) });
  const missing = await none.lookup({ title: 'Track' });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /introuvables/u);

  const empty = createLyrics({ fetchImpl: async () => response({}) });
  assert.equal((await empty.lookup({ title: 'Track' })).ok, false);

  const offline = createLyrics({ fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal((await offline.lookup({ title: 'Track' })).ok, false);

  const untitled = createLyrics({ fetchImpl: async () => response({ plainLyrics: 'x' }) });
  assert.equal((await untitled.lookup({})).ok, false);
});
