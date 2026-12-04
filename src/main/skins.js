'use strict';

// Appearance skins: data only, never code. A skin is one `.capri-skin` file holding 1 to 8 PNG
// layers drawn at the sprite's own size (240×420), stacked over the mascot in the overlay. Layers
// add on top of the cut-out and of each other; nothing replaces her, nothing executes, and no
// network is involved. One skin is active at a time, and installing, enabling or removing a skin
// never touches the palette/accessory data mods.
//
// Every value is validated here: the renderer never decides what a layer may be, and a bad layer
// is refused with a message that names the layer and the limit it broke.

const fs = require('node:fs');
const path = require('node:path');

const FORMAT = 1;
const GOOD_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
// The sprite canvas, as src/renderer/js/sprite.js draws it. A skin layer is exactly this size so
// it lines up with her body without any positioning data to validate.
const SPRITE_WIDTH = 240;
const SPRITE_HEIGHT = 420;
const MAX_LAYERS = 8;
const MAX_LAYER_BYTES = 96 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024;
const MAX_FILE_SIZE = 768 * 1024;
const MAX_NAME = 80;
const MAX_VERSION = 40;
const MAX_AUTHOR = 80;
const MAX_DESCRIPTION = 500;
const MAX_LAYER_NAME = 60;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/\r\n]+={0,2})$/;
const ALLOWED_KEYS = new Set(['format', 'id', 'name', 'version', 'author', 'description', 'permissions', 'layers']);
const ALLOWED_LAYER_KEYS = new Set(['id', 'name', 'data', 'blend']);
const BLENDS = new Set(['normal', 'add']);
const SAFE_SKIN_FILENAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}\.capri-skin$/;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

// A PNG data URL, decoded and measured: signature, real pixel size, and the byte limits that keep
// one skin small enough to keep in memory while she is on screen.
function decodeLayerPng(data, label) {
  if (typeof data !== 'string' || data.length > MAX_LAYER_BYTES * 2) {
    throw new Error(`${label}: the layer image must be a PNG data URL no larger than ${Math.round(MAX_LAYER_BYTES / 1024)} KB.`);
  }
  const match = PNG_DATA_URL.exec(data);
  if (!match) throw new Error(`${label}: the layer image must be an embedded PNG (data URL), not a file path or a web address.`);
  let bytes;
  try {
    bytes = Buffer.from(String(match[1]).replace(/\s+/g, ''), 'base64');
  } catch {
    throw new Error(`${label}: the layer PNG could not be decoded.`);
  }
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${label}: the layer is not a PNG image.`);
  }
  if (bytes.length > MAX_LAYER_BYTES) {
    throw new Error(`${label}: the layer PNG is ${Math.ceil(bytes.length / 1024)} KB; the limit is ${Math.round(MAX_LAYER_BYTES / 1024)} KB.`);
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width !== SPRITE_WIDTH || height !== SPRITE_HEIGHT) {
    throw new Error(`${label}: the layer must be ${SPRITE_WIDTH}×${SPRITE_HEIGHT} pixels (the size of Capri’s sprite); this one is ${width}×${height}.`);
  }
  return bytes;
}

function validateSkin(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('A skin must be a JSON object.');
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) throw new Error(`The skin contains an unsupported field: ${key}`);
  }
  if (raw.format !== FORMAT) throw new Error('Unsupported skin format.');
  if (typeof raw.id !== 'string' || !GOOD_ID.test(raw.id)) {
    throw new Error('The skin id must contain 1-48 lowercase letters, numbers, or dashes.');
  }
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > MAX_NAME) {
    throw new Error(`The skin name must contain 1-${MAX_NAME} characters.`);
  }
  if (raw.version !== undefined && (typeof raw.version !== 'string' || raw.version.length > MAX_VERSION)) {
    throw new Error('The skin version is invalid.');
  }
  if (raw.author !== undefined && (typeof raw.author !== 'string' || raw.author.length > MAX_AUTHOR)) {
    throw new Error('The skin author is invalid.');
  }
  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > MAX_DESCRIPTION)) {
    throw new Error('The skin description is invalid.');
  }
  // A skin may only ask for the appearance permission: this format has no other one to grant.
  if (raw.permissions !== undefined
    && (!Array.isArray(raw.permissions) || raw.permissions.some((item) => item !== 'appearance'))) {
    throw new Error('A skin may request only the appearance permission.');
  }
  if (!Array.isArray(raw.layers) || raw.layers.length < 1 || raw.layers.length > MAX_LAYERS) {
    throw new Error(`A skin must contain 1-${MAX_LAYERS} layers.`);
  }
  const ids = new Set();
  let total = 0;
  const layers = raw.layers.map((layer, index) => {
    const label = `Layer ${index + 1}`;
    if (!layer || typeof layer !== 'object' || Array.isArray(layer)) {
      throw new Error(`${label}: each layer must be an object with an id and a PNG.`);
    }
    for (const key of Object.keys(layer)) {
      if (!ALLOWED_LAYER_KEYS.has(key)) throw new Error(`${label} contains an unsupported field: ${key}`);
    }
    if (typeof layer.id !== 'string' || !GOOD_ID.test(layer.id)) {
      throw new Error(`${label}: the layer id must contain 1-48 lowercase letters, numbers, or dashes.`);
    }
    if (ids.has(layer.id)) throw new Error(`${label}: the layer id "${layer.id}" is used twice.`);
    if (layer.name !== undefined && (typeof layer.name !== 'string' || layer.name.length > MAX_LAYER_NAME)) {
      throw new Error(`${label}: the layer name must contain at most ${MAX_LAYER_NAME} characters.`);
    }
    const blend = layer.blend === undefined ? 'normal' : layer.blend;
    if (!BLENDS.has(blend)) throw new Error(`${label}: the blend must be "normal" or "add".`);
    const bytes = decodeLayerPng(layer.data, `${label} (${layer.id})`);
    total += bytes.length;
    ids.add(layer.id);
    return {
      id: layer.id,
      name: layer.name ? cleanText(layer.name, MAX_LAYER_NAME) : '',
      blend,
      data: layer.data,
    };
  });
  if (total > MAX_TOTAL_BYTES) {
    throw new Error(`A skin may hold ${Math.round(MAX_TOTAL_BYTES / 1024)} KB of PNG in total; this one holds ${Math.ceil(total / 1024)} KB.`);
  }
  return {
    format: FORMAT,
    id: raw.id,
    name: cleanText(raw.name, MAX_NAME),
    version: raw.version ? cleanText(raw.version, MAX_VERSION) : '',
    author: raw.author ? cleanText(raw.author, MAX_AUTHOR) : '',
    description: raw.description ? cleanText(raw.description, MAX_DESCRIPTION) : '',
    permissions: raw.permissions ? [...raw.permissions] : ['appearance'],
    layers: layers.map((layer) => clone(layer)),
  };
}

// Where one layer sits on the sprite: the whole canvas, so the renderer needs no coordinates.
function layerAppearance(layer) {
  return {
    src: layer.data,
    x: 0,
    y: 0,
    width: SPRITE_WIDTH,
    height: SPRITE_HEIGHT,
    anchor: 'top-left',
    blend: layer.blend,
  };
}

function createSkins({ userData, fsx = fs } = {}) {
  if (!userData) throw new Error('A user-data directory is required.');
  const root = path.join(userData, 'mods');
  const dir = path.join(root, 'skins');
  const activeFile = path.join(root, 'skins.json');

  function skinFile(id) {
    if (!GOOD_ID.test(String(id || ''))) throw new Error('Invalid skin id.');
    return path.join(dir, `${id}.capri-skin`);
  }

  function readActiveId() {
    try {
      const value = JSON.parse(fsx.readFileSync(activeFile, 'utf8'));
      return value && typeof value === 'object' && typeof value.active === 'string' && GOOD_ID.test(value.active)
        ? value.active
        : '';
    } catch {
      return '';
    }
  }

  function writeActiveId(id) {
    fsx.mkdirSync(root, { recursive: true });
    const tmp = `${activeFile}.tmp`;
    fsx.writeFileSync(tmp, JSON.stringify({ active: GOOD_ID.test(String(id || '')) ? String(id) : '' }, null, 2), { mode: 0o600 });
    fsx.renameSync(tmp, activeFile);
  }

  function read(file) {
    const stat = fsx.statSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE_SIZE) {
      throw new Error(`The skin file must be no larger than ${Math.round(MAX_FILE_SIZE / 1024)} KB.`);
    }
    let raw;
    try {
      raw = JSON.parse(fsx.readFileSync(file, 'utf8'));
    } catch {
      throw new Error('The skin file is not valid JSON.');
    }
    return validateSkin(raw);
  }

  function list() {
    if (!fsx.existsSync(dir)) return [];
    const active = readActiveId();
    const skins = [];
    for (const name of fsx.readdirSync(dir).filter((item) => item.endsWith('.capri-skin'))) {
      const file = path.join(dir, name);
      try {
        const skin = read(file);
        if (name !== `${skin.id}.capri-skin`) {
          skins.push({
            id: path.basename(name, '.capri-skin'),
            fileName: name,
            active: false,
            problem: `Rename this file to ${skin.id}.capri-skin to manage it.`,
          });
          continue;
        }
        skins.push({
          id: skin.id,
          fileName: name,
          name: skin.name,
          version: skin.version,
          author: skin.author,
          description: skin.description,
          layerCount: skin.layers.length,
          active: active === skin.id,
        });
      } catch (error) {
        skins.push({
          id: path.basename(name, '.capri-skin'),
          fileName: name,
          active: false,
          problem: String(error?.message || error),
        });
      }
    }
    return skins.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
  }

  function exists(id) {
    try {
      return fsx.statSync(skinFile(id)).isFile();
    } catch {
      return false;
    }
  }

  // Installs one skin file. An existing skin with the same id is never overwritten silently: the
  // user removes it first, so a half-written or different file cannot replace the one in use.
  function install(sourceFile) {
    const source = path.resolve(String(sourceFile || ''));
    if (path.extname(source).toLowerCase() !== '.capri-skin') throw new Error('Choose a .capri-skin file.');
    const skin = read(source);
    if (exists(skin.id)) {
      throw new Error(`A skin with the id "${skin.id}" is already installed. Remove it before installing this one.`);
    }
    fsx.mkdirSync(dir, { recursive: true });
    const destination = skinFile(skin.id);
    if (source === path.resolve(destination)) {
      // Already in place: nothing to copy, only make sure it is valid.
      return list().find((item) => item.id === skin.id);
    }
    const tmp = `${destination}.tmp`;
    fsx.writeFileSync(tmp, JSON.stringify(skin, null, 2), { flag: 'wx', mode: 0o600 });
    fsx.renameSync(tmp, destination);
    return list().find((item) => item.id === skin.id);
  }

  // One skin at a time: enabling another replaces it, and disabling the active one leaves none.
  function setEnabled(id, enabled) {
    const skinId = String(id || '');
    if (!GOOD_ID.test(skinId)) throw new Error('Invalid skin id.');
    if (!exists(skinId)) throw new Error('The skin is not installed.');
    read(skinFile(skinId)); // a broken file is never enabled
    const current = readActiveId();
    writeActiveId(enabled === true ? skinId : (current === skinId ? '' : current));
    return list().find((item) => item.id === skinId);
  }

  // Removing a skin removes its one file and clears it as active: no orphan is left behind.
  function uninstall(id) {
    const value = String(id || '');
    const fileName = GOOD_ID.test(value) ? `${value}.capri-skin` : SAFE_SKIN_FILENAME.test(value) ? value : '';
    if (!fileName) throw new Error('Invalid skin id.');
    const file = path.join(dir, fileName);
    const skinId = path.basename(fileName, '.capri-skin');
    if (readActiveId() === skinId) writeActiveId('');
    if (!fsx.existsSync(file)) return { ok: true, removed: false };
    fsx.unlinkSync(file);
    return { ok: true, removed: true };
  }

  // The active skin, with its layers ready to composite over the mascot. A missing or broken file
  // leaves her without a skin instead of holding a stale one.
  function active() {
    const id = readActiveId();
    if (!id || !exists(id)) {
      if (id) writeActiveId('');
      return null;
    }
    let skin;
    try {
      skin = read(skinFile(id));
    } catch {
      writeActiveId('');
      return null;
    }
    return {
      id: skin.id,
      name: skin.name,
      layers: skin.layers.map((layer, index) => ({
        id: `skin-${skin.id}-${index}-${layer.id}`,
        appearance: layerAppearance(layer),
      })),
    };
  }

  // What the overlay needs in its configuration: the id and size, never the images themselves.
  function summary() {
    const skin = active();
    return skin ? { id: skin.id, name: skin.name, layers: skin.layers.length } : null;
  }

  // Layers of any installed skin, for the Mods tab preview (on demand, never in every config).
  function layers(id) {
    const skinId = String(id || '');
    if (!GOOD_ID.test(skinId) || !exists(skinId)) throw new Error('The skin is not installed.');
    const skin = read(skinFile(skinId));
    return {
      id: skin.id,
      name: skin.name,
      layers: skin.layers.map((layer, index) => ({
        id: `preview-${skin.id}-${index}-${layer.id}`,
        appearance: layerAppearance(layer),
      })),
    };
  }

  return { dir, list, install, setEnabled, uninstall, active, summary, layers, read: (id) => read(skinFile(id)), validate: validateSkin };
}

module.exports = {
  createSkins, validateSkin, FORMAT, SPRITE_WIDTH, SPRITE_HEIGHT, MAX_LAYERS, MAX_LAYER_BYTES, MAX_TOTAL_BYTES,
};
