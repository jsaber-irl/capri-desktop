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
// AppleScript string unchanged.
const PROBE_SCRIPT = `(() => { try { const m = navigator.mediaSession ? navigator.mediaSession.metadata : null; const els = Array.from(document.querySelectorAll('audio,video')); const el = els.find((n) => !n.paused) || els[0] || null; const d = el && isFinite(el.duration) && el.duration > 0 ? el.duration : 0; const art = m && m.artwork && m.artwork.length ? m.artwork[m.artwork.length - 1].src : ''; return JSON.stringify({ title: m && m.title ? String(m.title) : '', artist: m && m.artist ? String(m.artist) : '', album: m && m.album ? String(m.album) : '', artwork: art, playing: el ? !el.paused && !el.ended : false, position: el && isFinite(el.currentTime) ? el.currentTime : 0, duration: d }); } catch (error) { return ''; } })()`;

function controlScript(action, value) {
  const seconds = Math.max(0, Number(value) || 0);
  return `(() => { try { const els = Array.from(document.querySelectorAll('audio,video')); const el = els.find((n) => !n.paused) || els[0] || null; if (!el) return 'missing'; if ('${action}' === 'play') { const p = el.play(); if (p && p.catch) p.catch(() => {}); return 'element'; } if ('${action}' === 'pause') { el.pause(); return 'element'; } if ('${action}' === 'seek') { el.currentTime = ${seconds}; return 'element'; } return 'unsupported'; } catch (error) { return 'error'; } })()`;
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

function createBrowserMedia({ platform = process.platform, execFile = cp.execFile, browsers = MAC_BROWSERS } = {}) {
  let cached = null;
  let cachedAt = 0;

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
      for (const tab of tabs.slice(0, MAX_TABS_PER_BROWSER)) {
        let info = null;
        try {
          info = readProbe(await runInTab(browser, tab.windowIndex, tab.tabIndex, PROBE_SCRIPT));
        } catch (error) {
          if (!isJavaScriptRefused(error)) errors.push(`${browser.app} : ${error?.message || 'lecture impossible'}`);
        }
        rows.push({
          // A tab that cannot be read is still shown, so the user knows why it is not controlled.
          id: `${browser.id}:${tab.windowIndex}:${tab.tabIndex}`,
          service: tab.service,
          app: browser.app,
          mode: 'web',
          status: info && info.playing ? 'playing' : 'paused',
          title: String(info?.title || '').trim() || cleanTabTitle(tab.title) || 'Onglet musical',
          artist: String(info?.artist || '').trim() || null,
          album: String(info?.album || '').trim() || null,
          artwork: String(info?.artwork || '').trim() || null,
          url: tab.url,
          position: info && Number.isFinite(Number(info.position)) ? Number(info.position) : null,
          duration: info && Number.isFinite(Number(info.duration)) && Number(info.duration) > 0 ? Number(info.duration) : null,
          canSeek: Boolean(info) && Number(info.duration) > 0,
          canRepeat: false,
          canVolume: false,
          canControl: Boolean(info),
          note: info
            ? null
            : `${browser.app} doit autoriser JavaScript depuis les événements Apple (menu Développer) pour contrôler cet onglet.`,
        });
      }
    }
    if (!rows.length && errors.length) throw new Error(errors[0]);
    return rows;
  };

  return {
    name: 'browser-media',
    async list() {
      if (platform !== 'darwin') return [];
      if (cached && Date.now() - cachedAt < CACHE_MS) return cached.map((row) => ({ ...row }));
      const rows = await readAll();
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
      if (!['play', 'pause', 'seek'].includes(action)) {
        throw new Error(`${browser.app} n’expose pas cette commande pour cet onglet : utilisez les touches média.`);
      }
      if (action === 'seek' && !Number.isFinite(Number(value))) throw new Error('Position de lecture invalide.');
      let outcome;
      try {
        outcome = String(await runInTab(browser, Number(windowIndex), Number(tabIndex), controlScript(action, value)) || '').trim();
      } catch (error) {
        if (isJavaScriptRefused(error)) {
          throw new Error(`${browser.app} doit autoriser JavaScript depuis les événements Apple (menu Développer) pour contrôler cet onglet.`);
        }
        throw new Error(`${browser.app} a refusé la commande : ${error?.message || error}`);
      }
      if (outcome === 'missing') throw new Error(`${browser.app} ne joue aucun média dans cet onglet.`);
      if (outcome === 'unsupported') return { ok: false, status: 'unsupported', error: `${browser.app} n’expose pas cette commande.` };
      if (outcome === 'error') throw new Error(`${browser.app} a refusé la commande.`);
      return { ok: true, mechanism: 'element' };
    },
  };
}

module.exports = {
  MAC_BROWSERS,
  PROBE_SCRIPT,
  createBrowserMedia,
  musicTarget,
  cleanTabTitle,
  controlScript,
  TAB_SCRIPT,
};
