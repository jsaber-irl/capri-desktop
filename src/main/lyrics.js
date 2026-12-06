'use strict';

// Lyrics come from LRCLIB, a free catalogue of plain and synced words: no key, no account,
// and only the track's own title, artist, album and duration travel. Nothing is stored: the
// answer is shown, then forgotten.
const ENDPOINT = 'https://lrclib.net/api';
const TIMEOUT_MS = 8000;
const USER_AGENT = 'Capri (https://github.com/jsaber-irl/capri-desktop)';

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function createLyrics({ fetchImpl = fetch } = {}) {
  async function ask(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response?.ok) return null;
      return await response.json();
    } catch (error) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // One exact read first (the catalogue matches a title, artist, album and duration), then a
  // search of the same title when a page's own reading differs by a word.
  async function lookup({ title, artist, album, duration } = {}) {
    const track = clean(title);
    const singer = clean(artist);
    if (!track) return { ok: false, status: 'not_found', error: 'Aucun morceau en cours.' };
    const exact = new URLSearchParams({ track_name: track });
    if (singer) exact.set('artist_name', singer);
    const record = clean(album);
    if (record) exact.set('album_name', record);
    const seconds = Number(duration);
    if (Number.isFinite(seconds) && seconds > 0) exact.set('duration', String(Math.round(seconds)));
    const found = await ask(`${ENDPOINT}/get?${exact}`);
    if (found?.plainLyrics || found?.syncedLyrics) {
      return {
        ok: true,
        lyrics: String(found.plainLyrics || found.syncedLyrics),
        synced: Boolean(found.syncedLyrics && !found.plainLyrics),
        source: 'lrclib',
      };
    }
    const search = new URLSearchParams({ q: `${track} ${singer}`.trim(), track_name: track });
    if (singer) search.set('artist_name', singer);
    const rows = await ask(`${ENDPOINT}/search?${search}`);
    const row = Array.isArray(rows) ? rows.find((entry) => entry?.plainLyrics || entry?.syncedLyrics) : null;
    if (!row) return { ok: false, status: 'not_found', error: 'Paroles introuvables pour ce morceau.' };
    return {
      ok: true,
      lyrics: String(row.plainLyrics || row.syncedLyrics),
      synced: Boolean(row.syncedLyrics && !row.plainLyrics),
      source: 'lrclib',
    };
  }

  return { lookup };
}

module.exports = { createLyrics, clean };
