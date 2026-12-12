'use strict';

// The curated list her Mods directory window shows, the small local store behind its stars, and the
// download of a mod that is not shipped with her. A catalog is data only: one JSON file naming files
// that travel with her (a relative `.capri-mod`) or files she may fetch (an HTTPS address).
//
// Nothing here executes anything. A downloaded file is validated with the same `validateMod()` an
// import uses, before it reaches the disk. A rating is yours alone and stays in her data folder.

const fs = require('node:fs');
const path = require('node:path');
const { validateMod, modPreview } = require('./data-mods');

const CATALOG_FORMAT = 1;
const MAX_CATALOG_SIZE = 256 * 1024;
const MAX_ENTRIES = 100;
const MAX_NAME = 80;
const MAX_VERSION = 40;
const MAX_AUTHOR = 80;
const MAX_DESCRIPTION = 500;
const MAX_URL = 2048;
const MAX_MOD_BYTES = 512 * 1024;
const KINDS = new Set(['palette', 'appearance', 'music']);
const GOOD_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const ENTRY_KEYS = new Set(['id', 'name', 'version', 'author', 'description', 'kind', 'file', 'url']);
const ROOT_KEYS = new Set(['format', 'updated', 'entries']);
const SAFE_PART = /^[\p{L}\p{N} _.-]+$/u;

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function validateUrl(value) {
  let url;
  try { url = new URL(String(value || '')); } catch { throw new Error('A mod address must be an HTTPS URL.'); }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
    throw new Error('A mod address must be an HTTPS URL without credentials.');
  }
  if (String(value).length > MAX_URL) throw new Error('The mod address is too long.');
  return url.href;
}

// A relative file inside the catalog folder only: no absolute path, no `..`, no folder jump. The same
// shape rule the accessory images use, so a catalog cannot reach anything it did not ship with.
function validateCatalogFile(value) {
  const source = String(value || '');
  if (!source || source.length > 200 || source.startsWith('/') || source.startsWith('\\')) {
    throw new Error('A catalog file must be a relative path.');
  }
  const parts = source.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || !SAFE_PART.test(part))
    || !/\.capri-mod$/i.test(parts.at(-1) || '')) {
    throw new Error('A catalog file must be a relative .capri-mod path inside the catalog folder.');
  }
  return parts.join('/');
}

function normalizeEntry(raw, index) {
  const label = `Entry ${index + 1}`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label}: each entry must be an object.`);
  for (const key of Object.keys(raw)) {
    if (!ENTRY_KEYS.has(key)) throw new Error(`${label} contains an unsupported field: ${key}`);
  }
  if (typeof raw.id !== 'string' || !GOOD_ID.test(raw.id)) {
    throw new Error(`${label}: the id must contain 1-48 lowercase letters, numbers, or dashes.`);
  }
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > MAX_NAME) {
    throw new Error(`${label}: the name must contain 1-${MAX_NAME} characters.`);
  }
  if (raw.version !== undefined && (typeof raw.version !== 'string' || raw.version.length > MAX_VERSION)) {
    throw new Error(`${label}: the version is invalid.`);
  }
  if (raw.author !== undefined && (typeof raw.author !== 'string' || raw.author.length > MAX_AUTHOR)) {
    throw new Error(`${label}: the author is invalid.`);
  }
  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > MAX_DESCRIPTION)) {
    throw new Error(`${label}: the description is invalid.`);
  }
  const kind = raw.kind === undefined ? 'palette' : String(raw.kind);
  if (!KINDS.has(kind)) throw new Error(`${label}: the kind must be palette, appearance, or music.`);
  if ((raw.file === undefined) === (raw.url === undefined)) {
    throw new Error(`${label}: an entry needs exactly one source, file or url.`);
  }
  return {
    id: raw.id,
    name: cleanText(raw.name, MAX_NAME),
    version: raw.version ? cleanText(raw.version, MAX_VERSION) : '',
    author: raw.author ? cleanText(raw.author, MAX_AUTHOR) : '',
    description: raw.description ? cleanText(raw.description, MAX_DESCRIPTION) : '',
    kind,
    file: raw.file === undefined ? '' : validateCatalogFile(raw.file),
    url: raw.url === undefined ? '' : validateUrl(raw.url),
  };
}

// One catalog: a format number, an optional date, and at most 100 entries with unique ids.
function normalizeCatalog(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('A mod catalog must be a JSON object.');
  for (const key of Object.keys(raw)) {
    if (!ROOT_KEYS.has(key)) throw new Error(`The catalog contains an unsupported field: ${key}`);
  }
  if (raw.format !== CATALOG_FORMAT) throw new Error('Unsupported mod catalog format.');
  if (raw.updated !== undefined && (typeof raw.updated !== 'string' || raw.updated.length > 40)) {
    throw new Error('The catalog date is invalid.');
  }
  if (!Array.isArray(raw.entries) || raw.entries.length > MAX_ENTRIES) {
    throw new Error(`A catalog holds at most ${MAX_ENTRIES} entries.`);
  }
  const ids = new Set();
  const entries = raw.entries.map((entry, index) => {
    const next = normalizeEntry(entry, index);
    if (ids.has(next.id)) throw new Error(`The id "${next.id}" appears twice in the catalog.`);
    ids.add(next.id);
    return next;
  });
  return { format: CATALOG_FORMAT, updated: raw.updated ? cleanText(raw.updated, 40) : '', entries };
}

// Adds what Main needs to draw a card: the file resolved inside the catalog folder, whether that file
// is really there, and the preview `modPreview()` builds from a file that passes the import schema.
// A file that is missing or invalid is listed without a preview; installing it still fails loudly.
function catalogEntries(raw, { platform = process.platform, fsx = fs, root = '' } = {}) {
  const catalog = normalizeCatalog(raw);
  const base = path.resolve(root || '.');
  return catalog.entries.map((entry) => {
    const file = entry.file ? path.resolve(base, ...entry.file.split('/')) : '';
    if (file && file !== base && !file.startsWith(base + path.sep)) {
      throw new Error(`The catalog file for "${entry.id}" must stay inside the catalog folder.`);
    }
    let preview = null;
    let available = false;
    if (file) {
      try {
        const stat = fsx.statSync(file);
        available = stat.isFile() && stat.size <= MAX_MOD_BYTES;
        if (available) {
          const mod = validateMod(JSON.parse(fsx.readFileSync(file, 'utf8')), platform);
          if (mod.id !== entry.id) throw new Error(`the file holds ${mod.id}`);
          preview = modPreview(mod);
        }
      } catch {
        available = false;
        preview = null;
      }
    }
    return { ...entry, file, availableLocally: available, preview };
  });
}

function readCatalog({ catalogFile, platform = process.platform, fsx = fs } = {}) {
  if (!catalogFile) throw new Error('A catalog file is required.');
  const stat = fsx.statSync(catalogFile);
  if (!stat.isFile() || stat.size > MAX_CATALOG_SIZE) throw new Error('The mod catalog is too large or is not a file.');
  let raw;
  try { raw = JSON.parse(fsx.readFileSync(catalogFile, 'utf8')); } catch { throw new Error('The mod catalog is not valid JSON.'); }
  const entries = catalogEntries(raw, { platform, fsx, root: path.dirname(catalogFile) });
  return { entries };
}

// Your own stars, one file in her data folder (mode 0600). 0 clears a rating; 1 to 5 sets it.
function createRatings({ userData, fsx = fs } = {}) {
  if (!userData) throw new Error('A user-data directory is required.');
  const file = path.join(userData, 'mods', 'ratings.json');

  function read() {
    let value;
    try { value = JSON.parse(fsx.readFileSync(file, 'utf8')); } catch { return {}; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const ratings = {};
    for (const [id, stars] of Object.entries(value)) {
      const count = Number(stars);
      if (GOOD_ID.test(id) && Number.isInteger(count) && count >= 1 && count <= 5) ratings[id] = count;
    }
    return ratings;
  }

  function write(ratings) {
    fsx.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fsx.writeFileSync(tmp, JSON.stringify(ratings, null, 2), { mode: 0o600 });
    fsx.renameSync(tmp, file);
  }

  function rate(id, stars) {
    const modId = String(id || '');
    if (!GOOD_ID.test(modId)) throw new Error('Invalid mod id.');
    const count = Number(stars);
    if (!Number.isInteger(count) || count < 0 || count > 5) throw new Error('A rating is a whole number from 0 to 5.');
    const ratings = read();
    if (count === 0) delete ratings[modId];
    else ratings[modId] = count;
    write(ratings);
    return count;
  }

  return { file, read, rate, get: (id) => read()[String(id || '')] || 0 };
}

// One mod file over HTTPS, with a hard size limit. The bytes are returned to Main, which validates and
// imports them through the ordinary path; this function never writes to the catalog or the mods folder.
async function fetchModBytes(url, { fetchImpl = globalThis.fetch, maxBytes = MAX_MOD_BYTES, timeoutMs = 20000 } = {}) {
  const href = validateUrl(url);
  if (typeof fetchImpl !== 'function') throw new Error('Downloads are not available here.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(href, { redirect: 'follow', signal: controller.signal });
    if (!response || response.ok !== true) {
      throw new Error(`The mod could not be downloaded (HTTP ${response?.status || '?'}).`);
    }
    // A redirect must not drop the transport: only an HTTPS address may be followed.
    if (response.url && !String(response.url).startsWith('https://')) {
      throw new Error('The download was redirected to an insecure address.');
    }
    const declared = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`The mod is larger than ${Math.round(maxBytes / 1024)} KB.`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error(`The mod is larger than ${Math.round(maxBytes / 1024)} KB.`);
    if (!bytes.length) throw new Error('The download was empty.');
    return bytes;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The download took too long and was stopped.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  CATALOG_FORMAT,
  MAX_ENTRIES,
  MAX_MOD_BYTES,
  normalizeCatalog,
  catalogEntries,
  readCatalog,
  createRatings,
  fetchModBytes,
};
