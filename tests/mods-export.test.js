'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDataMods } = require('../src/main/data-mods');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-mods-export-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function install(t, mods, id, name) {
  const source = path.join(mods.dir, '..', `${id}-source.capri-mod`);
  fs.writeFileSync(source, JSON.stringify({
    format: 1, id, name, version: '1.0',
    palette: { hue: 0.55, mix: 1, sat: 1, val: 1, fx: { red: '#22ccff', violet: '#3355ff' } },
  }));
  mods.import(source);
}

test('an installed mod exports as a validated copy and never overwrites a file', (t) => {
  const dir = fixture(t);
  const mods = createDataMods({ userData: dir, platform: 'linux' });
  install(t, mods, 'ocean', 'Ocean');
  const destination = path.join(dir, 'exported', 'ocean.capri-mod');

  const result = mods.exportMod('ocean', destination);
  assert.deepEqual(result, { ok: true, file: destination });
  assert.equal(fs.existsSync(destination), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(destination, 'utf8')).id, 'ocean');
  assert.equal(fs.statSync(destination).mode & 0o777, 0o600);
  assert.throws(() => mods.exportMod('ocean', destination), /already exists/i);
});

test('exporting refuses an unknown mod, a wrong extension and an invalid source', (t) => {
  const dir = fixture(t);
  const mods = createDataMods({ userData: dir, platform: 'linux' });
  install(t, mods, 'ocean', 'Ocean');
  assert.throws(() => mods.exportMod('missing', path.join(dir, 'x.capri-mod')), /not installed/i);
  assert.throws(() => mods.exportMod('ocean', path.join(dir, 'x.json')), /\.capri-mod/i);

  fs.writeFileSync(path.join(mods.dir, 'broken.capri-mod'), '{"format":1}');
  assert.throws(() => mods.exportMod('broken', path.join(dir, 'broken-out.capri-mod')), /format|id|name|palette|mod/i);
  assert.equal(fs.existsSync(path.join(dir, 'broken-out.capri-mod')), false);
});
