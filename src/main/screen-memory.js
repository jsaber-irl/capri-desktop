'use strict';

// Her explicit screen memory: a picture of your screen stored only when you ask for one, from the
// data window. The periodic vision flow (eyes.js → screen.js) never calls this module: nothing here
// runs on a timer, at startup, or as a side effect of another action.
//
// The image bytes stay in their own folder, one JPEG per capture, mode 0600. The index beside them
// holds only what the data window shows: a short label, the date, the size. A malformed index entry
// is ignored, and a JPEG without a valid entry is reported as an orphan instead of being kept
// silently.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CATEGORY = 'screen';
const DIR_NAME = 'screen-memory';
const INDEX_NAME = 'screen-memory.json';
// Bounded on the way in and on the way back: a capture past this is refused rather than stored, and
// an index entry claiming more is not trusted.
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_LABEL = 80;
const MAX_ENTRIES = 500;
const MAX_SOURCE = 40;
const DAY_MS = 86400000;
const ID_RE = /^[0-9a-f][0-9a-f-]{7,39}$/i;
const FILE_RE = /^[0-9a-f][0-9a-f-]{7,39}\.jpg$/i;
const ORPHAN_PREFIX = 'orphan:';
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

function cleanText(value, max) {
  // Control characters would break a one-line label and the index is read back from disk, so
  // nothing here is trusted verbatim.
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function generatedLabel(at) {
  return `Capture ${new Date(at).toISOString().slice(0, 16).replace('T', ' ')}`;
}

function isJpeg(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length > JPEG.length && buffer.subarray(0, 3).equals(JPEG);
}

function createScreenMemory({ userData, clock = () => Date.now(), fsx = fs, maxBytes = MAX_BYTES } = {}) {
  if (!userData) throw new Error('A user-data directory is required.');
  const dir = path.join(userData, DIR_NAME);
  const file = path.join(userData, INDEX_NAME);
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.min(maxBytes, MAX_BYTES) : MAX_BYTES;

  // Only an entry with every field it needs, in the shape this module writes, survives a read.
  const normalizeEntry = (entry) => {
    const id = String(entry?.id || '');
    if (!ID_RE.test(id)) return null;
    if (String(entry?.file || '') !== `${id}.jpg`) return null;
    const created = Date.parse(entry?.createdAt);
    if (!Number.isFinite(created)) return null;
    const bytes = Number(entry?.bytes);
    if (!Number.isFinite(bytes) || bytes < JPEG.length || bytes > limit) return null;
    return {
      id,
      file: `${id}.jpg`,
      label: cleanText(entry?.label, MAX_LABEL) || generatedLabel(created),
      category: CATEGORY,
      source: cleanText(entry?.source, MAX_SOURCE) || 'explicit-capture',
      createdAt: new Date(created).toISOString(),
      bytes: Math.trunc(bytes),
    };
  };

  const read = () => {
    try {
      const value = JSON.parse(fsx.readFileSync(file, 'utf8'));
      if (!Array.isArray(value?.entries)) return { version: 1, entries: [] };
      const seen = new Set();
      const entries = [];
      for (const raw of value.entries) {
        const entry = normalizeEntry(raw);
        if (!entry || seen.has(entry.id)) continue;
        seen.add(entry.id);
        entries.push(entry);
      }
      return { version: 1, entries: entries.slice(-MAX_ENTRIES) };
    } catch {
      return { version: 1, entries: [] };
    }
  };

  const write = (value) => {
    fsx.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    fsx.writeFileSync(temporary, JSON.stringify({ version: 1, entries: value.entries.slice(-MAX_ENTRIES) }, null, 2), { mode: 0o600 });
    fsx.renameSync(temporary, file);
  };

  const fileFor = (entry) => path.join(dir, entry.file);

  // Files in her screen-memory folder that no valid entry describes: a damaged index never means
  // the picture is silently kept, and never means it is silently dropped either.
  const orphans = () => {
    let names = [];
    try {
      names = fsx.readdirSync(dir);
    } catch {
      return [];
    }
    const known = new Set(read().entries.map((entry) => entry.file));
    return names
      .filter((name) => FILE_RE.test(name) && !known.has(name))
      .slice(0, MAX_ENTRIES)
      .map((name) => {
        let bytes = 0;
        try { bytes = fsx.statSync(path.join(dir, name)).size; } catch { bytes = 0; }
        return { id: `${ORPHAN_PREFIX}${name}`, file: name, bytes, orphan: true };
      });
  };

  const list = () => read().entries.slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  // One capture, one file. Nothing is written when the bytes are not a bounded JPEG.
  const capture = ({ base64, label = '', createdAt = null } = {}) => {
    // `Number(null)` is 0, which would date the capture in 1970: only a positive timestamp counts.
    const requested = Number(createdAt);
    const at = Number.isFinite(requested) && requested > 0 ? requested : clock();
    const data = String(base64 || '');
    if (!data) return { ok: false, error: 'Aucune capture n’a été reçue.' };
    // Base64 is about a third larger than the bytes it carries: refuse an oversized payload before
    // decoding it.
    if (data.length > Math.ceil(limit * 4 / 3) + 8) return { ok: false, error: 'Capture trop volumineuse : rien n’a été enregistré.' };
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { ok: false, error: 'Capture illisible : rien n’a été enregistré.' };
    const buffer = Buffer.from(data, 'base64');
    if (!isJpeg(buffer)) return { ok: false, error: 'Le format de la capture n’est pas reconnu : rien n’a été enregistré.' };
    if (buffer.length > limit) return { ok: false, error: 'Capture trop volumineuse : rien n’a été enregistré.' };
    const id = crypto.randomUUID();
    const target = path.join(dir, `${id}.jpg`);
    try {
      fsx.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fsx.writeFileSync(target, buffer, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      return { ok: false, error: error?.message || 'La capture n’a pas pu être enregistrée.' };
    }
    const entry = {
      id,
      file: `${id}.jpg`,
      label: cleanText(label, MAX_LABEL) || generatedLabel(at),
      category: CATEGORY,
      source: 'explicit-capture',
      createdAt: new Date(at).toISOString(),
      bytes: buffer.length,
    };
    try {
      const value = read();
      value.entries.push(entry);
      write(value);
    } catch (error) {
      // No index entry means the picture would become an orphan: remove it instead of keeping a
      // capture the user cannot see or delete.
      try { fsx.rmSync(target, { force: true }); } catch {}
      return { ok: false, error: error?.message || 'La capture n’a pas pu être indexée.' };
    }
    return { ok: true, entry };
  };

  // `id` is either an entry id or `orphan:<file name>`: both are validated here, never trusted from
  // the renderer.
  const remove = (id) => {
    const value = String(id || '');
    if (value.startsWith(ORPHAN_PREFIX)) {
      const name = value.slice(ORPHAN_PREFIX.length);
      if (!FILE_RE.test(name)) return { ok: false, error: 'Fichier de capture inconnu.' };
      if (!orphans().some((item) => item.file === name)) return { ok: false, error: 'Ce fichier n’est pas un orphelin de la mémoire d’écran.' };
      try { fsx.rmSync(path.join(dir, name), { force: true }); } catch (error) { return { ok: false, error: error?.message || 'Fichier non supprimé.' }; }
      const verified = !fsx.existsSync(path.join(dir, name));
      return verified ? { ok: true, orphan: true } : { ok: false, error: 'Suppression non vérifiée.' };
    }
    const state = read();
    const entry = state.entries.find((item) => item.id === value);
    if (!entry) return { ok: false, error: 'Capture introuvable.' };
    try { fsx.rmSync(fileFor(entry), { force: true }); } catch {}
    write({ ...state, entries: state.entries.filter((item) => item.id !== entry.id) });
    const verified = !read().entries.some((item) => item.id === entry.id) && !fsx.existsSync(fileFor(entry));
    return verified ? { ok: true, file: entry.file } : { ok: false, error: 'Suppression non vérifiée.' };
  };

  // Entries past the policy: counted here, removed only by the caller (privacy-tools) after the
  // preview it shows.
  const expired = (days, now = clock()) => {
    const value = Math.floor(Number(days));
    if (!Number.isFinite(value) || value <= 0) return [];
    return list().filter((entry) => Date.parse(entry.createdAt) + value * DAY_MS < now);
  };

  const prune = (days) => {
    const targets = expired(days);
    let removed = 0;
    for (const entry of targets) {
      if (remove(entry.id).ok) removed += 1;
    }
    return removed;
  };

  const clear = () => {
    const state = read();
    const removed = state.entries.length + orphans().length;
    for (const entry of state.entries) {
      try { fsx.rmSync(fileFor(entry), { force: true }); } catch {}
    }
    for (const item of orphans()) {
      try { fsx.rmSync(path.join(dir, item.file), { force: true }); } catch {}
    }
    write({ version: 1, entries: [] });
    let remaining = 1;
    try { remaining = fsx.readdirSync(dir).filter((name) => FILE_RE.test(name)).length; } catch { remaining = 0; }
    const empty = read().entries.length === 0 && remaining === 0;
    return { ok: empty, removed, verified: empty };
  };

  const status = () => {
    const entries = list();
    return {
      count: entries.length + orphans().length,
      bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0) + orphans().reduce((sum, item) => sum + item.bytes, 0),
      dir,
      file,
      maxBytes: limit,
    };
  };

  return { CATEGORY, DIR_NAME, INDEX_NAME, MAX_BYTES: limit, dir, file, capture, list, orphans, remove, clear, expired, prune, status, fileFor };
}

module.exports = { createScreenMemory, SCREEN_CATEGORY: CATEGORY, SCREEN_DIR: DIR_NAME, SCREEN_INDEX: INDEX_NAME, MAX_SCREEN_BYTES: MAX_BYTES, MAX_LABEL };
