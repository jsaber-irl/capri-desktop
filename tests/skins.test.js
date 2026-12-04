'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createSkins, validateSkin, SPRITE_WIDTH, SPRITE_HEIGHT, MAX_LAYERS, MAX_LAYER_BYTES,
} = require('../src/main/skins');
const { createDataMods } = require('../src/main/data-mods');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-skins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A PNG header with real dimensions: skins.js reads the signature and the IHDR size, which is all it
// needs to refuse any layer that would not line up with the sprite.
function png(width, height, padding = 0) {
  const bytes = Buffer.alloc(40 + padding);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes, 0);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

const dataOf = (width = SPRITE_WIDTH, height = SPRITE_HEIGHT, padding = 0) =>
  `data:image/png;base64,${png(width, height, padding).toString('base64')}`;

function layer(id, extra = {}) {
  return { id, data: dataOf(), ...extra };
}

function skin(overrides = {}) {
  return {
    format: 1,
    id: 'neon-halo',
    name: 'Neon halo',
    version: '1.0',
    layers: [layer('halo')],
    ...overrides,
  };
}

test('a skin accepts PNG layers at the sprite size and refuses everything else', () => {
  const valid = validateSkin(skin({ layers: [layer('halo'), layer('visor', { blend: 'add', name: 'Visor' })] }));
  assert.equal(valid.layers.length, 2);
  assert.equal(valid.layers[0].blend, 'normal');
  assert.equal(valid.layers[1].blend, 'add');
  assert.deepEqual(valid.permissions, ['appearance']);

  assert.throws(() => validateSkin(skin({ layers: [layer('halo', { data: dataOf(512, 512) })] })), /240×420/);
  assert.throws(() => validateSkin(skin({ layers: [layer('halo', { data: './halo.png' })] })), /embedded PNG/i);
  assert.throws(() => validateSkin(skin({ layers: [layer('halo', { data: 'https://example.com/a.png' })] })), /embedded PNG/i);
  assert.throws(() => validateSkin(skin({ layers: [layer('halo', { blend: 'multiply' })] })), /normal.*add|add.*normal/);
  assert.throws(() => validateSkin(skin({ layers: [layer('halo'), layer('halo')] })), /used twice/);
  assert.throws(() => validateSkin(skin({ layers: [layer('halo', { script: 'process.exit(1)' })] })), /unsupported field/);
  assert.throws(() => validateSkin(skin({ layers: [] })), /1-8 layers/);
  assert.throws(() => validateSkin(skin({ layers: Array.from({ length: MAX_LAYERS + 1 }, (_, i) => layer(`l${i}`)) })), /1-8 layers/);
  assert.throws(() => validateSkin(skin({ code: 'x' })), /unsupported field/);
  assert.throws(() => validateSkin(skin({ name: '  ' })), /name must contain/);
  assert.throws(() => validateSkin(skin({ id: 'Neon Halo' })), /skin id/);
  assert.throws(() => validateSkin(skin({ format: 2 })), /Unsupported skin format/);
  assert.throws(() => validateSkin(skin({ permissions: ['code'] })), /only the appearance permission/);

  assert.throws(
    () => validateSkin(skin({ layers: [layer('halo', { data: dataOf(SPRITE_WIDTH, SPRITE_HEIGHT, MAX_LAYER_BYTES + 1) })] })),
    /no larger than|limit is/,
  );
  // Six layers under the per-layer cap still overflow the whole-skin budget.
  const heavy = Array.from({ length: 6 }, (_, i) => layer(`l${i}`, { data: dataOf(SPRITE_WIDTH, SPRITE_HEIGHT, 95 * 1024) }));
  assert.throws(() => validateSkin(skin({ layers: heavy })), /KB of PNG in total/);
});

test('the example skin shipped for mod authors is valid and imports as it is', (t) => {
  const file = path.join(__dirname, 'mods', 'example-skin.capri-skin');
  const skin = validateSkin(JSON.parse(fs.readFileSync(file, 'utf8')));
  assert.equal(skin.id, 'example-skin');
  assert.equal(skin.layers.length, 2);
  assert.deepEqual(skin.layers.map((layer) => [layer.id, layer.blend]), [['halo', 'normal'], ['visor', 'add']]);
  assert.deepEqual(skin.permissions, ['appearance']);

  // It goes through the real import path, and its own file name is the one skins.js expects.
  const dir = fixture(t);
  const skins = createSkins({ userData: dir });
  const installed = skins.install(file);
  assert.equal(installed.id, 'example-skin');
  assert.equal(installed.layerCount, 2);
  assert.equal(skins.setEnabled('example-skin', true).active, true);
  assert.equal(skins.active().layers.length, 2);
});

test('a skin is installed, active one at a time, and removed without leaving a file', (t) => {
  const dir = fixture(t);
  const skins = createSkins({ userData: dir });
  const first = path.join(dir, 'neon-halo.capri-skin');
  const second = path.join(dir, 'visor.capri-skin');
  fs.writeFileSync(first, JSON.stringify(skin()));
  fs.writeFileSync(second, JSON.stringify(skin({
    id: 'visor', name: 'Visor', layers: [layer('glass', { blend: 'add' })],
  })));

  const installed = skins.install(first);
  assert.equal(installed.id, 'neon-halo');
  assert.equal(installed.layerCount, 1);
  assert.equal(installed.active, false);
  assert.equal(skins.list().length, 1);
  assert.throws(() => skins.install(first), /already installed/);

  assert.equal(skins.setEnabled('neon-halo', true).active, true);
  assert.deepEqual(skins.summary(), { id: 'neon-halo', name: 'Neon halo', layers: 1 });

  skins.install(second);
  skins.setEnabled('visor', true);
  assert.deepEqual(skins.list().map((item) => [item.id, item.active]), [['neon-halo', false], ['visor', true]]);

  skins.setEnabled('visor', false);
  assert.equal(skins.summary(), null);
  skins.setEnabled('visor', true);

  assert.equal(skins.uninstall('visor').removed, true);
  assert.equal(skins.summary(), null);
  const leftovers = fs.readdirSync(skins.dir).filter((name) => !name.endsWith('.capri-skin'));
  assert.deepEqual(leftovers, [], 'uninstall leaves nothing behind in the skins folder');
  assert.deepEqual(skins.list().map((item) => item.id), ['neon-halo']);
  assert.equal(skins.uninstall('visor').removed, false);
  assert.throws(() => skins.setEnabled('missing', true), /not installed/);
});

test('the active skin hands the overlay layers placed exactly over the sprite', (t) => {
  const dir = fixture(t);
  const skins = createSkins({ userData: dir });
  fs.writeFileSync(path.join(dir, 'neon-halo.capri-skin'), JSON.stringify(skin({
    layers: [layer('halo'), layer('visor', { blend: 'add' })],
  })));
  skins.install(path.join(dir, 'neon-halo.capri-skin'));
  skins.setEnabled('neon-halo', true);

  const active = skins.active();
  assert.equal(active.id, 'neon-halo');
  assert.equal(active.layers.length, 2);
  for (const { appearance } of active.layers) {
    assert.equal(appearance.x, 0);
    assert.equal(appearance.y, 0);
    assert.equal(appearance.width, SPRITE_WIDTH);
    assert.equal(appearance.height, SPRITE_HEIGHT);
    assert.equal(appearance.anchor, 'top-left');
    assert.match(appearance.src, /^data:image\/png;base64,/);
  }
  assert.equal(active.layers[1].appearance.blend, 'add');
  assert.equal(new Set(active.layers.map((item) => item.id)).size, 2, 'layer ids are unique once composed');

  // A file broken between two launches leaves her without a skin instead of a half-loaded one.
  fs.writeFileSync(path.join(skins.dir, 'neon-halo.capri-skin'), JSON.stringify(skin({ layers: [layer('halo', { data: dataOf(10, 10) })] })));
  assert.equal(skins.active(), null);
  assert.equal(skins.summary(), null);
});

test('data mods describe their preview with validated colours and a loadable image', (t) => {
  const dir = fixture(t);
  const mods = createDataMods({ userData: dir, platform: 'linux' });
  const write = (id, body) => {
    fs.writeFileSync(path.join(mods.dir, `${id}.capri-mod`), JSON.stringify({ format: 1, id, name: id, version: '1.0', ...body }));
    return mods.list().find((item) => item.id === id);
  };
  fs.mkdirSync(mods.dir, { recursive: true });

  const palette = write('ocean', { palette: { hue: 1.4, mix: 1, fx: { red: '#22CCFF' } } });
  assert.deepEqual(palette.preview.colors, { primary: '#22ccff', secondary: '#7b3dff' });
  assert.equal(palette.preview.hue, 1, 'a hue above the sprite range is clamped for the preview');

  const embedded = write('hat', {
    appearance: { type: 'accessory', data: dataOf(64, 64), x: 400, y: -200, width: 8, height: 320 },
  });
  assert.equal(embedded.preview.kind, 'accessory');
  assert.equal(embedded.preview.image, `data:image/png;base64,${png(64, 64).toString('base64')}`);
  assert.equal(embedded.preview.remoteHost, '');
  assert.deepEqual(embedded.preview.layout, { x: 400, y: -200, width: 8, height: 320, anchor: 'center' });

  const remote = write('badge', { appearance: { type: 'accessory', src: 'https://example.com/badge.png', anchor: 'top-left' } });
  assert.equal(remote.preview.image, 'https://example.com/badge.png');
  assert.equal(remote.preview.remoteHost, 'example.com');
  assert.equal(remote.preview.layout.anchor, 'top-left');

  // A relative image source is valid for the mod itself but is never handed to the renderer.
  const relative = write('star', { appearance: { type: 'accessory', src: './star.png' } });
  assert.equal(relative.preview.image, '');
});
