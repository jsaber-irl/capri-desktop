'use strict';

// Safari, Chrome, Edge, Brave and Vivaldi already play music on the sites people use. This
// adapter reads the tab that is really playing (through the page's own Media Session metadata)
// instead of opening a Capri window: nothing is scraped, and the page's own media element keeps
// the playback. Reading the tab list needs Automation; executing a small probe in a tab needs
// the browser's "Allow JavaScript from Apple Events" setting, so a tab without it is still
// listed, read-only, with the reason.
const cp = require('node:child_process');

const MAC_BROWSERS = Object.freeze([
  Object.freeze({ id: 'safari', app: 'Safari', kind: 'safari' }),
  Object.freeze({ id: 'chrome', app: 'Google Chrome', kind: 'chromium' }),
  Object.freeze({ id: 'edge', app: 'Microsoft Edge', kind: 'chromium' }),
  Object.freeze({ id: 'brave', app: 'Brave Browser', kind: 'chromium' }),
  Object.freeze({ id: 'vivaldi', app: 'Vivaldi', kind: 'chromium' }),
]);

const MAX_TABS_PER_BROWSER = 6;
const CACHE_MS = 1200;

// A tab is only ever read when its address is one of these known music sites: the rest of the
// browsing stays private to the browser.
const MUSIC_TARGETS = Object.freeze([
  { test: (host) => /(^|\.)music\.youtube\.com$/.test(host), service: 'youtube' },
  { test: (host, path) => /(^|\.)youtube\.com$/.test(host) && /^\/(watch|shorts|playlist|embed)/.test(path), service: 'youtube' },
  { test: (host) => /(^|\.)open\.spotify\.com$/.test(host), service: 'spotify' },
  { test: (host) => /(^|\.)deezer\.com$/.test(host), service: 'deezer' },
  { test: (host) => /(^|\.)soundcloud\.com$/.test(host), service: 'soundcloud' },
  { test: (host) => /(^|\.)music\.apple\.com$/.test(host), service: 'apple' },
  { test: (host) => /(^|\.)tidal\.com$/.test(host), service: 'tidal' },
]);

// Runs in the page's own world, as one line with no double quotes so it can travel inside an
// AppleScript string unchanged. Only the page's own Media Session metadata, its playing element
// and — on Spotify — the fixed now-playing controls are read: the whole artwork list is returned
// so the largest one can be chosen here, and no other page content is ever scraped. Spotify's web
// player is a React app whose playback is often reachable only through its own DOM, so that
// fallback is part of the same constant probe rather than a second, broader injection.
function probeScript(service = '') {
  const spotify = service === 'spotify';
  return [
    `(() => { try {`,
    `const isSpotify = ${spotify};`,
    `const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();`,
    `const text = (selectors) => { for (const selector of selectors) { const node = document.querySelector(selector); const value = norm(node ? node.textContent : ''); if (value) return value; } return ''; };`,
    `const image = (selectors) => { for (const selector of selectors) { const node = document.querySelector(selector); if (!node) continue; let src = node.tagName === 'IMG' ? String(node.currentSrc || node.src || '') : ''; if (!src) { try { const view = node.ownerDocument && node.ownerDocument.defaultView; const style = view ? view.getComputedStyle(node) : null; const match = style ? /url\\(([^)]+)\\)/.exec(style.backgroundImage || '') : null; if (match) src = match[1].replace(/^['\\x22]|['\\x22]$/g, ''); } catch (error) {} } if (src) return src; } return ''; };`,
    `const clock = (value) => { const match = /^(?:(\\d+):)?(\\d{1,2}):(\\d{2})$/.exec(String(value || '').trim()); if (!match) return null; const total = Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]); return Number.isFinite(total) ? total : null; };`,
    `const docs = [document];`,
    `for (let i = 0; i < docs.length && i < 8; i++) { for (const frame of Array.from(docs[i].querySelectorAll('iframe'))) { try { const inner = frame.contentDocument; if (inner && docs.indexOf(inner) === -1) docs.push(inner); } catch (error) {} } }`,
    `const session = navigator.mediaSession || null;`,
    `const meta = session ? session.metadata : null;`,
    `const els = docs.flatMap((doc) => Array.from(doc.querySelectorAll('audio,video')));`,
    `const reading = els.find((node) => !node.paused && !node.ended);`,
    `const el = reading || els.find((node) => !node.paused) || els.find((node) => node.currentTime > 0 && isFinite(node.duration) && node.duration > 0) || els[0] || null;`,
    `const artwork = meta && meta.artwork ? Array.from(meta.artwork).map((item) => ({ src: item && item.src ? String(item.src) : '', sizes: item && item.sizes ? String(item.sizes) : '' })) : [];`,
    `if (isSpotify && !artwork.some((item) => item.src)) { const cover = image(['[data-testid=cover-art-image]', '.now-playing img[data-testid=cover-art-image]', '.now-playing-bar img[data-testid=cover-art-image]']); if (cover) artwork.push({ src: cover, sizes: '' }); }`,
    `const button = isSpotify ? document.querySelector('[data-testid=control-button-playpause],[data-testid=play-button]') : null;`,
    `const label = button ? String(button.getAttribute('aria-label') || '') : '';`,
    `const declared = session ? String(session.playbackState || '').toLowerCase() : '';`,
    `const title = meta && meta.title ? String(meta.title) : (isSpotify ? text(['[data-testid=context-item-info-title]', '[data-testid=nowplaying-track-link]', '[data-testid=context-item-link]', '.now-playing .track-info__name a', '.now-playing-bar .track-info__name a']) : '');`,
    `const artist = meta && meta.artist ? String(meta.artist) : (isSpotify ? text(['[data-testid=context-item-info-subtitles]', '.now-playing .track-info__artists a', '.now-playing-bar .track-info__artists a']) : '');`,
    `const domPosition = isSpotify ? clock(text(['[data-testid=playback-position]', '.playback-bar__progress-time-elapsed'])) : null;`,
    `const domDuration = isSpotify ? clock(text(['[data-testid=playback-duration]', '.playback-bar__progress-time:last-of-type'])) : null;`,
    `return JSON.stringify({ version: 3, title, artist, album: meta && meta.album ? String(meta.album) : '', artwork, playing: Boolean(reading) || declared === 'playing' || (isSpotify && /pause|pausa|pausar|pausieren|pauze|anhalten|暂停|一時停止|일시정지/i.test(label)), playbackState: declared, position: el && isFinite(el.currentTime) ? el.currentTime : (domPosition == null ? 0 : domPosition), duration: el && isFinite(el.duration) && el.duration > 0 ? el.duration : (domDuration || 0), element: el ? String(el.tagName || '').toLowerCase() : '' });`,
    `} catch (error) { return ''; } })()`,
  ].join(' ');
}

const PROBE_SCRIPT = probeScript('spotify');

// A track can last a day (a long mix); anything past that is a page reporting nonsense.
const MAX_MEDIA_SECONDS = 24 * 60 * 60;
const MAX_ARTWORK_PIXELS = 1024;
const ARTWORK_SCHEME = /^(https?:\/\/|data:image\/)/i;

// The control payload is fixed per action and service. Spotify's own transport buttons are used
// when the page exposes no media element (or exposes a paused ad element next to the real one):
// the state is read first so a toggle is never clicked in the wrong direction, and next/previous
// drive the same buttons the listener would use.
function controlScript(action, value, service = '') {
  const seconds = Math.max(0, Number(value) || 0);
  const spotify = service === 'spotify';
  return [
    `(() => { try {`,
    `const docs = [document];`,
    `for (let i = 0; i < docs.length && i < 8; i++) { for (const frame of Array.from(docs[i].querySelectorAll('iframe'))) { try { const inner = frame.contentDocument; if (inner && docs.indexOf(inner) === -1) docs.push(inner); } catch (error) {} } }`,
    `const els = docs.flatMap((doc) => Array.from(doc.querySelectorAll('audio,video')));`,
    `const el = els.find((node) => !node.paused && !node.ended) || els.find((node) => !node.paused) || els.find((node) => node.currentTime > 0 && isFinite(node.duration) && node.duration > 0) || els[0] || null;`,
    `const isSpotify = ${spotify};`,
    `const click = (selectors) => { for (const selector of selectors) { const node = document.querySelector(selector); if (node && !node.disabled && node.getAttribute('aria-disabled') !== 'true') { node.click(); return true; } } return false; };`,
    `const spotifyState = () => { const session = navigator.mediaSession || null; const declared = session ? String(session.playbackState || '').toLowerCase() : ''; if (declared === 'playing') return true; if (declared === 'paused') return false; for (const node of Array.from(document.querySelectorAll('[data-testid=control-button-playpause],[data-testid=play-button]'))) { const label = String(node.getAttribute('aria-label') || ''); if (/pause|pausa|pausar|pausieren|pauze|anhalten|暂停|一時停止|일시정지/i.test(label)) return true; if (/play|lecture|reproduire|reproducir|wiedergabe|afspelen|再生|播放/i.test(label)) return false; } return null; };`,
    `if ('${action}' === 'play' || '${action}' === 'pause') { const wantPlay = '${action}' === 'play'; if (isSpotify) { const state = spotifyState(); if (state === wantPlay) return 'already'; if (click(['[data-testid=control-button-playpause]', '[data-testid=play-button]'])) return 'button'; } if (el) { if (wantPlay) { if (!el.paused) return 'already'; const started = el.play(); if (started && started.catch) started.catch(() => {}); return 'element'; } if (el.paused) return 'already'; el.pause(); return 'element'; } return isSpotify ? 'unsupported' : 'missing'; }`,
    `if ('${action}' === 'seek') { if (!el) return 'unsupported'; el.currentTime = ${seconds}; return 'element'; }`,
    `if ('${action}' === 'next' || '${action}' === 'previous') { if (isSpotify) { const selectors = '${action}' === 'next' ? ['[data-testid=control-button-skip-forward]'] : ['[data-testid=control-button-skip-back]']; if (click(selectors)) return 'button'; } return 'unsupported'; }`,
    `return 'unsupported';`,
    `} catch (error) { return 'error'; } })()`,
  ].join(' ');
}

const execFileAsync = (execFile, file, args, options = {}) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 8000, maxBuffer: 1024 * 1024, windowsHide: true, ...options }, (error, stdout, stderr) => {
    if (error) { error.stderr = String(stderr || ''); reject(error); return; }
    resolve(String(stdout || '').trim());
  });
});

function appleScriptLiteral(text) {
  return `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const TAB_SCRIPT = (app) => `tell application ${appleScriptLiteral(app)}
  set out to ""
  set wi to 0
  repeat with w in windows
    set wi to wi + 1
    set ti to 0
    repeat with t in tabs of w
      set ti to ti + 1
      try
        set out to out & wi & "¦" & ti & "¦" & (title of t) & "¦" & (URL of t) & linefeed
      end try
    end repeat
  end repeat
  return out
end tell`;

function musicTarget(url) {
  let parsed;
  try { parsed = new URL(String(url)); } catch { return null; }
  if (!/^https?:$/.test(parsed.protocol)) return null;
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname || '/';
  const target = MUSIC_TARGETS.find((item) => item.test(host, path));
  return target ? { service: target.service } : null;
}

function cleanTabTitle(value) {
  return String(value || '')
    .replace(/\s+[-–—]\s+(YouTube Music|YouTube|Spotify|Deezer|SoundCloud|Apple Music|TIDAL)\s*$/i, '')
    // Spotify titles a playing tab "Track - song and lyrics by Artist | Spotify" or
    // "Track - Artist | Spotify"; both reduce to the track name without the service suffix.
    .replace(/\s*[|•]\s*Spotify\s*$/i, '')
    .replace(/\s+[-–—]\s+song(?: and lyrics)? by\s+.+$/i, '')
    .replace(/^Spotify\s*[–—]\s*Web Player$/i, 'Spotify')
    .trim()
    .slice(0, 200);
}

function isJavaScriptRefused(error) {
  const raw = `${error?.stderr || ''} ${error?.message || ''}`;
  return /JavaScript from Apple Events|executing JavaScript through AppleScript is turned off|not allowed|not authorized|\(-1743\)|\(-1728\)/i.test(raw);
}

function readProbe(raw) {
  try {
    const value = JSON.parse(String(raw || ''));
    return value && typeof value === 'object' ? value : null;
  } catch { return null; }
}

// A duration or a position is either a usable number of seconds or nothing at all: NaN, a
// negative value and a page that reports a day-long track are all refused here, once.
function readSeconds(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > MAX_MEDIA_SECONDS) return null;
  return number;
}

function artworkSizes(value) {
  const match = /^(\d{1,4})\s*[x×]\s*(\d{1,4})$/i.exec(String(value || '').trim());
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { width, height, area: width * height } : null;
}

// Media Session hands over every artwork size the service publishes. The largest one that stays
// under a sane ceiling is used (a 5000px cover is a wasted download on a 56px square), and the
// smallest larger one when they all exceed it. A missing or unusable entry means no artwork at
// all rather than a broken image.
function pickArtwork(list) {
  const entries = typeof list === 'string'
    ? [{ src: list, sizes: '' }]
    : (Array.isArray(list) ? list : []);
  const candidates = entries.flatMap((entry) => {
    const src = String(entry?.src || '').trim();
    if (!src || src.length > 2048 || !ARTWORK_SCHEME.test(src)) return [];
    const size = artworkSizes(entry?.sizes);
    return [{ src, size }];
  });
  if (!candidates.length) return null;
  const sized = candidates.filter((entry) => entry.size);
  const chosen = sized.length
    ? sized.filter((entry) => entry.size.area <= MAX_ARTWORK_PIXELS * MAX_ARTWORK_PIXELS)
      .sort((a, b) => b.size.area - a.size.area)[0]
      || sized.sort((a, b) => a.size.area - b.size.area)[0]
    : candidates[candidates.length - 1];
  return chosen ? { src: chosen.src, size: chosen.size ? `${chosen.size.width}x${chosen.size.height}` : '' } : null;
}

// The pure parse step: everything a web reader shows is decided here from the tab's own probe, so
// the three services behave the same way and a broken field never reaches the player.
function parseProbe(raw, { service = '', app = '', tabTitle = '', url = '' } = {}) {
  const parsed = typeof raw === 'string' ? readProbe(raw) : raw;
  const value = parsed && typeof parsed === 'object' ? parsed : {};
  const element = ['audio', 'video'].includes(String(value.element || '')) ? String(value.element) : null;
  const artwork = pickArtwork(value.artwork);
  const duration = readSeconds(value.duration);
  const reported = readSeconds(value.position);
  // A position past the end is a stale page, not a seek target the player could use.
  const position = reported == null ? null : (duration == null ? reported : Math.min(reported, duration));
  const playing = typeof value.playing === 'boolean'
    ? value.playing
    : String(value.playbackState || '').toLowerCase() === 'playing';
  const album = String(value.album || '').trim().slice(0, 200) || null;
  return {
    version: Number(value.version) || 1,
    service,
    app,
    url: url || '',
    // A stable reader kind ("tab" when nothing could be read in the page), plus the element the
    // page really plays through, which is what explains a service that reports no clock.
    readerKind: element ? 'element' : 'tab',
    element,
    title: String(value.title || '').trim().slice(0, 200) || cleanTabTitle(tabTitle) || '',
    artist: String(value.artist || '').trim().slice(0, 200) || null,
    album,
    // The Media Session has one collection field: a service that plays a playlist names it there
    // instead of an album, so the player can show whichever one the page really reports.
    playlist: album,
    collection: album,
    artwork: artwork ? artwork.src : null,
    artworkSize: artwork ? artwork.size : '',
    playing,
    playbackState: String(value.playbackState || '').trim().slice(0, 20) || null,
    position,
    duration,
  };
}

function createBrowserMedia({ platform = process.platform, execFile = cp.execFile, browsers = MAC_BROWSERS } = {}) {
  let cached = null;
  let cachedAt = 0;
  let inflight = null;

  const isRunning = async (app) => {
    try { await execFileAsync(execFile, 'pgrep', ['-x', app]); return true; }
    catch (error) { if (error?.code === 1) return false; throw error; }
  };

  const runInTab = (browser, windowIndex, tabIndex, script) => {
    const command = browser.kind === 'safari'
      ? `do JavaScript ${appleScriptLiteral(script)} in tab ${tabIndex} of window ${windowIndex}`
      : `execute (tab ${tabIndex} of window ${windowIndex}) javascript ${appleScriptLiteral(script)}`;
    return execFileAsync(execFile, 'osascript', ['-e', `tell application ${appleScriptLiteral(browser.app)} to ${command}`]);
  };

  const readTabs = async (browser) => {
    const output = await execFileAsync(execFile, 'osascript', ['-e', TAB_SCRIPT(browser.app)]);
    return String(output || '').split(/\r?\n/).flatMap((line) => {
      const [windowIndex, tabIndex, title, url] = line.split('¦');
      const windowNumber = Number(windowIndex);
      const tabNumber = Number(tabIndex);
      if (!Number.isInteger(windowNumber) || !Number.isInteger(tabNumber) || !url) return [];
      const target = musicTarget(url);
      if (!target) return [];
      return [{ windowIndex: windowNumber, tabIndex: tabNumber, title: String(title || ''), url: String(url), service: target.service }];
    });
  };

  const readAll = async () => {
    const rows = [];
    const errors = [];
    for (const browser of browsers) {
      let running = false;
      try { running = await isRunning(browser.app); } catch (error) { errors.push(error?.message || String(error)); continue; }
      if (!running) continue;
      let tabs;
      try { tabs = await readTabs(browser); }
      catch (error) {
        errors.push(isJavaScriptRefused(error)
          ? `${browser.app} doit autoriser Capri dans Réglages Système > Confidentialité et sécurité > Automatisation.`
          : `${browser.app} : ${error?.message || 'onglets illisibles'}`);
        continue;
      }
      // Probes run side by side: a browser with several music tabs answers in about the time of
      // its slowest tab instead of adding one round trip per tab to every poll.
      const probed = await Promise.all(tabs.slice(0, MAX_TABS_PER_BROWSER).map(async (tab) => {
        let raw = null;
        let info = null;
        try {
          raw = await runInTab(browser, tab.windowIndex, tab.tabIndex, probeScript(tab.service));
          info = readProbe(raw) ? parseProbe(raw, { service: tab.service, app: browser.app, tabTitle: tab.title, url: tab.url }) : null;
        } catch (error) {
          if (!isJavaScriptRefused(error)) errors.push(`${browser.app} : ${error?.message || 'lecture impossible'}`);
        }
        return {
          // A tab that cannot be read is still shown, so the user knows why it is not controlled.
          id: `${browser.id}:${tab.windowIndex}:${tab.tabIndex}`,
          service: tab.service,
          app: browser.app,
          mode: 'web',
          status: info && info.playing ? 'playing' : 'paused',
          title: String(info?.title || '').trim() || cleanTabTitle(tab.title) || 'Onglet musical',
          artist: String(info?.artist || '').trim() || null,
          album: String(info?.album || '').trim() || null,
          playlist: String(info?.playlist || '').trim() || null,
          collection: String(info?.collection || '').trim() || null,
          artwork: String(info?.artwork || '').trim() || null,
          artworkSize: String(info?.artworkSize || '').trim() || '',
          readerKind: info ? info.readerKind : 'tab',
          url: tab.url,
          position: info && Number.isFinite(Number(info.position)) ? Number(info.position) : null,
          duration: info && Number.isFinite(Number(info.duration)) && Number(info.duration) > 0 ? Number(info.duration) : null,
          // The page reports fractional seconds; the card keeps the milliseconds and when they
          // were read, so its clock stays exact between two reads.
          positionMs: info && Number.isFinite(Number(info.position)) ? Math.round(Number(info.position) * 1000) : null,
          durationMs: info && Number.isFinite(Number(info.duration)) && Number(info.duration) > 0 ? Math.round(Number(info.duration) * 1000) : null,
          positionAt: info ? Date.now() : null,
          // Seeking needs the page's own media element. A Spotify tab read through its transport
          // buttons still shows its clock, but its progress bar stays read-only instead of
          // pretending a seek it cannot perform.
          canSeek: Boolean(info && info.element && Number(info.duration) > 0),
          canRepeat: false,
          canVolume: false,
          canControl: Boolean(info),
          note: info
            ? null
            : `${browser.app} doit autoriser JavaScript depuis les événements Apple (Afficher > Développeur) pour contrôler cet onglet.`,
        };
      }));
      rows.push(...probed);
    }
    if (!rows.length && errors.length) throw new Error(errors[0]);
    return rows;
  };

  return {
    name: 'browser-media',
    async list() {
      if (platform !== 'darwin') return [];
      if (cached && Date.now() - cachedAt < CACHE_MS) return cached.map((row) => ({ ...row }));
      // The card polls and a command can look at the same instant: one tab read is shared.
      if (!inflight) inflight = readAll().finally(() => { inflight = null; });
      const rows = await inflight;
      cached = rows;
      cachedAt = Date.now();
      return rows.map((row) => ({ ...row }));
    },
    async control(session, action, value) {
      if (platform !== 'darwin') throw new Error('La lecture des onglets n’est pas disponible sur ce système.');
      if (action === 'repeat') throw new Error(`${session?.app || 'Ce navigateur'} ne règle pas la lecture en boucle depuis Capri.`);
      if (['volume', 'volup', 'voldown'].includes(action)) throw new Error(`${session?.app || 'Ce navigateur'} ne règle pas son volume depuis Capri.`);
      const [browserId, windowIndex, tabIndex] = String(session?.id || '').split(':');
      const browser = browsers.find((item) => item.id === browserId);
      if (!browser || !Number(windowIndex) || !Number(tabIndex)) throw new Error('Onglet musical inconnu.');
      if (!['play', 'pause', 'seek', 'next', 'previous'].includes(action)) {
        throw new Error(`${browser.app} n’expose pas cette commande pour cet onglet.`);
      }
      if (action === 'seek' && !Number.isFinite(Number(value))) throw new Error('Position de lecture invalide.');
      let outcome;
      try {
        outcome = String(await runInTab(browser, Number(windowIndex), Number(tabIndex), controlScript(action, value, session?.service)) || '').trim();
      } catch (error) {
        if (isJavaScriptRefused(error)) {
          throw new Error(`${browser.app} doit autoriser JavaScript depuis les événements Apple (Afficher > Développeur) pour contrôler cet onglet.`);
        }
        throw new Error(`${browser.app} a refusé la commande : ${error?.message || error}`);
      }
      if (outcome === 'missing') throw new Error(`${browser.app} ne joue aucun média dans cet onglet.`);
      if (outcome === 'unsupported') return { ok: false, status: 'unsupported', error: `${browser.app} n’expose pas cette commande pour cet onglet.` };
      if (outcome === 'error') throw new Error(`${browser.app} a refusé la commande.`);
      // The next list must reflect the command that was just accepted, not the state cached
      // before it: the card refreshes a moment later and should already show the new one.
      cachedAt = 0;
      if (outcome === 'already') return { ok: true, mechanism: 'state' };
      return { ok: true, mechanism: outcome === 'button' ? 'button' : 'element' };
    },
  };
}

module.exports = {
  MAC_BROWSERS,
  PROBE_SCRIPT,
  probeScript,
  MAX_MEDIA_SECONDS,
  createBrowserMedia,
  musicTarget,
  cleanTabTitle,
  controlScript,
  TAB_SCRIPT,
  readProbe,
  readSeconds,
  pickArtwork,
  parseProbe,
};
