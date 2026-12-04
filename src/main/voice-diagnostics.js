'use strict';

// How her voice is doing, kept between runs. A speech engine that fails says why once, in her
// panel, and then everyone forgets: the same failure comes back a week later with no history to
// compare it to, and nothing offers the voice that would have worked instead. This is that memory,
// bounded and local: which engine is picked and whether it is usable, the device it runs on, the
// size of its cache, how long the last line took to make, how fast the last download went, and the
// last few repairable failures — with the engine to fall back to.
//
// What it never holds: the text of anything she said, an API key, an address of a provider, or a
// path outside the folders she made under her own data directory. Errors are codes, not messages.
// The file is 0600 and rewritten atomically, like her action journal.

const fs = require('node:fs');
const path = require('node:path');

const FILE = 'voice-diagnostics.json';
const VERSION = 1;
const MAX_ERRORS = 20;
const MAX_TEXT = 80;
const MAX_FILES = 4000; // a cache is measured by walking it: never more than this many entries
// A model hub cache nests a handful of folders deep (cache/hub/models--x/snapshots/<rev>/file), and
// the weights are at the bottom: a shallow walk would report a cache of a few kilobytes.
const MAX_DEPTH = 6;
const MAX_MS = 30 * 60 * 1000; // no line ever took longer than this: a value above it is a wrong clock

const ENGINES = Object.freeze(['system', 'piper', 'chatterbox', 'openai', 'elevenlabs', 'fish', 'custom']);
const CLOUD = Object.freeze(['openai', 'elevenlabs', 'fish', 'custom']);
// A refusal is a code, not a sentence: the windows localise it (hub-lines.js), and a code cannot
// carry provider text, a URL or a file name into the file.
const CODES = Object.freeze([
  'nokey', 'nourl', 'badkey', 'timeout', 'network', 'http', 'decode', 'device', 'model', 'install',
  'missing', 'stopped', 'unknown',
]);

function cleanText(value, max = MAX_TEXT) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function cleanEngine(value) {
  const id = cleanText(value, 20).toLowerCase();
  return ENGINES.includes(id) ? id : '';
}

function cleanCode(value) {
  const code = cleanText(value, 20).toLowerCase();
  return CODES.includes(code) ? code : 'unknown';
}

// A duration in milliseconds, bounded: 0 means "not measured".
function cleanMs(value) {
  const ms = Math.floor(Number(value));
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, MAX_MS) : 0;
}

function cleanCount(value) {
  const count = Math.floor(Number(value));
  return Number.isFinite(count) && count > 0 ? Math.min(count, 1e9) : 0;
}

function cleanError(entry, now) {
  return {
    at: Number.isFinite(entry?.at) ? entry.at : now,
    engine: cleanEngine(entry?.engine) || 'unknown',
    code: cleanCode(entry?.code),
  };
}

function cleanGeneration(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const ms = cleanMs(entry.ms);
  if (!ms) return null;
  const chars = cleanCount(entry.chars);
  return {
    at: Number.isFinite(entry.at) ? entry.at : 0,
    engine: cleanEngine(entry.engine) || 'unknown',
    ms,
    chars,
    charsPerSecond: chars ? Math.round((chars / ms) * 1000 * 10) / 10 : 0,
  };
}

function cleanDownload(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const ms = cleanMs(entry.ms);
  const bytes = cleanCount(entry.bytes);
  if (!ms || !bytes) return null;
  return {
    at: Number.isFinite(entry.at) ? entry.at : 0,
    engine: cleanEngine(entry.engine) || 'unknown',
    what: cleanText(entry.what, 24) || 'model',
    bytes,
    // bytes per second, rounded: the one number that says whether a download was slow or the
    // network was
    bytesPerSecond: Math.round((bytes / ms) * 1000),
  };
}

// The size of a cache she made, walked no further than MAX_FILES entries and MAX_DEPTH levels so a
// huge folder cannot freeze her start-up. A folder that is not there is simply empty.
function measureDirs(dirs, { fsx = fs, maxFiles = MAX_FILES, maxDepth = MAX_DEPTH } = {}) {
  const queue = (Array.isArray(dirs) ? dirs : [])
    .filter((dir) => typeof dir === 'string' && dir)
    .map((dir) => [dir, 0]);
  const seen = new Set();
  let bytes = 0;
  let files = 0;
  while (queue.length && files < maxFiles) {
    const [dir, depth] = queue.shift();
    if (seen.has(dir)) continue;
    seen.add(dir);
    let entries;
    try {
      entries = fsx.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue; // not there, or not readable: nothing to add
    }
    for (const entry of entries) {
      if (files >= maxFiles) break;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue; // (a link is not something she put there)
      if (entry.isDirectory()) {
        if (depth + 1 <= maxDepth) queue.push([full, depth + 1]);
        continue;
      }
      try {
        bytes += fsx.statSync(full).size || 0;
        files += 1;
      } catch {
        // (vanished between the read and the stat)
      }
    }
  }
  return { path: seen.size ? [...seen][0] : '', bytes, files };
}

// Whether an engine can speak right now, as a code the windows translate:
// ready, off (not running), error, nokey (no key saved), nourl (no address set).
function engineStates({ cfg = {}, keys = {}, piper = null, chatterbox = null } = {}) {
  const stateOf = (status) => {
    const value = String(status?.phase || '');
    if (value === 'ready') return 'ready';
    if (value === 'failed') return 'error';
    return 'off';
  };
  const own = (key) => Boolean(keys?.[key]);
  const piperState = stateOf(piper);
  const external = String(cfg.chatterboxUrl || '').trim();
  const chatterState = external ? 'ready' : stateOf(chatterbox);
  const states = [
    { id: 'system', state: 'ready', detail: 'offline' },
    { id: 'piper', state: piperState, detail: piperState === 'ready' ? cleanText(piper?.voice, 40) : '' },
    {
      id: 'chatterbox',
      state: chatterState,
      detail: external ? 'server' : chatterState === 'ready' ? cleanText(chatterbox?.device, 20) : '',
    },
    { id: 'openai', state: own('openai') ? 'ready' : 'nokey', detail: '' },
    { id: 'elevenlabs', state: own('elevenlabs') ? 'ready' : 'nokey', detail: '' },
    { id: 'fish', state: own('fish') ? 'ready' : 'nokey', detail: '' },
    { id: 'custom', state: String(cfg.ttsUrl || '').trim() ? 'ready' : 'nourl', detail: '' },
  ];
  return states;
}

// The free voices, in the order they are tried: what a broken engine should become. System always
// works, so there is always one — except when the system voice is what she already uses.
function fallbackOrder(engine) {
  if (engine === 'system') return [];
  if (engine === 'piper') return ['system', 'chatterbox'];
  if (engine === 'chatterbox') return ['piper', 'system'];
  return ['piper', 'system', 'chatterbox'];
}

function fallbackFor(states, engine) {
  const usable = new Set(states.filter((s) => s.state === 'ready').map((s) => s.id));
  const id = fallbackOrder(engine).find((candidate) => usable.has(candidate));
  return id ? { engine: id } : null;
}

function createVoiceDiagnostics({ userData, clock = () => Date.now(), fsx = fs } = {}) {
  if (!userData) throw new Error('A user-data directory is required.');
  const file = path.join(userData, FILE);
  let record = null; // read once, then kept in memory

  function read() {
    if (record) return record;
    try {
      const value = JSON.parse(fsx.readFileSync(file, 'utf8'));
      const errors = Array.isArray(value?.errors) ? value.errors.filter((e) => Number.isFinite(e?.at)) : [];
      record = {
        version: VERSION,
        lastGeneration: cleanGeneration(value?.lastGeneration),
        lastDownload: cleanDownload(value?.lastDownload),
        errors: errors.map((e) => cleanError(e, 0)).slice(-MAX_ERRORS),
      };
    } catch {
      record = { version: VERSION, lastGeneration: null, lastDownload: null, errors: [] };
    }
    return record;
  }

  function persist() {
    try {
      fsx.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fsx.writeFileSync(tmp, JSON.stringify(record, null, 2), { mode: 0o600 });
      fsx.renameSync(tmp, file);
    } catch {
      // her voice does not stop because a note could not be written
    }
  }

  function pushError({ engine, code }) {
    const note = read();
    note.errors.push(cleanError({ at: clock(), engine, code }, clock()));
    if (note.errors.length > MAX_ERRORS) note.errors.splice(0, note.errors.length - MAX_ERRORS);
  }

  // One line made (or not): how long the engine took, and the failure's code when it failed. This
  // is the only place a generation is written down — never its text.
  function recordAttempt({ engine, ms, ok = true, chars = 0, code = '' } = {}) {
    const note = read();
    const id = cleanEngine(engine) || 'unknown';
    const duration = cleanMs(ms);
    if (ok) {
      const generation = cleanGeneration({ at: clock(), engine: id, ms: duration, chars });
      if (generation) note.lastGeneration = generation;
    } else {
      pushError({ engine: id, code });
    }
    persist();
    return ok ? note.lastGeneration : note.errors[note.errors.length - 1] || null;
  }

  function recordError({ engine, code } = {}) {
    return recordAttempt({ engine, ok: false, code });
  }

  // A finished download of a program, a voice or a model: how many bytes, in how long.
  function recordDownload({ engine, what = 'model', bytes, ms } = {}) {
    const note = read();
    const download = cleanDownload({ at: clock(), engine, what, bytes, ms });
    if (download) note.lastDownload = download;
    persist();
    return download;
  }

  function errors() {
    return [...read().errors].reverse(); // newest first
  }

  function lastGeneration() {
    return read().lastGeneration;
  }

  function lastDownload() {
    return read().lastDownload;
  }

  function reset() {
    record = { version: VERSION, lastGeneration: null, lastDownload: null, errors: [] };
    persist();
    return { ok: true };
  }

  // Everything a window (or a report) shows. `cacheDirs` are the folders she made herself; only
  // those are walked. Cheap enough for a failure reply: pass `measureCache: false` to skip the walk.
  function report({
    cfg = {}, keys = {}, piper = null, chatterbox = null, cacheDirs = [], measureCache = true,
  } = {}) {
    const states = engineStates({ cfg, keys, piper, chatterbox });
    const engine = cleanEngine(cfg.ttsEngine) || 'system';
    const current = states.find((s) => s.id === engine) || states[0];
    const cache = measureCache ? measureDirs(cacheDirs, { fsx }) : null;
    return {
      at: clock(),
      version: VERSION,
      engine,
      usable: current.state === 'ready',
      state: current.state,
      detail: current.detail,
      fallback: fallbackFor(states, engine),
      engines: states,
      cache: cache && cache.files ? cache : null,
      lastGeneration: read().lastGeneration,
      lastDownload: read().lastDownload,
      errors: errors().slice(0, MAX_ERRORS),
    };
  }

  return { recordAttempt, recordError, recordDownload, report, errors, lastGeneration, lastDownload, reset, file };
}

// The voice part of her diagnostics report: one line, codes only, nothing private.
function voiceDiagnosticsText(report) {
  if (!report) return 'voice: unknown';
  const cache = report.cache ? `${Math.round(report.cache.bytes / (1024 * 1024))} MB in ${report.cache.files} files` : 'not measured';
  const last = report.lastGeneration
    ? `${report.lastGeneration.ms} ms (${report.lastGeneration.charsPerSecond} chars/s, ${report.lastGeneration.engine})`
    : 'none yet';
  const download = report.lastDownload
    ? `${Math.round(report.lastDownload.bytesPerSecond / 1024)} KB/s (${report.lastDownload.what})`
    : 'none yet';
  const errors = report.errors.length
    ? report.errors.slice(0, 5).map((e) => `${e.code}/${e.engine}`).join(', ')
    : 'none';
  const fallback = report.fallback ? report.fallback.engine : 'none';
  return [
    `voice: engine=${report.engine}; state=${report.state}; usable=${report.usable}; fallback=${fallback}`,
    `  cache=${cache}; last=${last}; download=${download}; errors=${errors}`,
  ].join('\n');
}

module.exports = {
  createVoiceDiagnostics,
  voiceDiagnosticsText,
  engineStates,
  fallbackFor,
  fallbackOrder,
  measureDirs,
  cleanCode,
  cleanEngine,
  ENGINES,
  CODES,
  MAX_ERRORS,
  FILE,
};
