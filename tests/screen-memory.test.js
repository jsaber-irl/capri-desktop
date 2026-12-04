'use strict';

// Her explicit screen memory: one picture per user request, bounded, indexed, mode 0600, deletable,
// and covered by the same retention policy and deletion receipts as any other memory. Nothing here
// runs on a timer, and the periodic vision flow never touches this store.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createScreenMemory } = require('../src/main/screen-memory');
const { createStructuredMemory } = require('../src/main/structured-memory');
const { createPrivacyTools } = require('../src/main/privacy-tools');

const JPEG_HEAD = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const jpeg = (bytes = 96) => Buffer.concat([JPEG_HEAD, Buffer.alloc(bytes)]).toString('base64');
const DAY_MS = 86400000;

function fixture(t, { capture = async () => jpeg(), maxBytes, fsx } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-screen-memory-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let configValue = { reminders: [], memoryRetentionDays: 0, theme: 'classic' };
  const config = {
    load: () => configValue,
    save: (patch) => { configValue = { ...configValue, ...patch }; },
    flush() {},
    reset() { configValue = {}; },
  };
  const structuredMemory = createStructuredMemory({ file: path.join(dir, 'structured-memory.json') });
  const screenMemory = createScreenMemory({ userData: dir, maxBytes, ...(fsx ? { fsx } : {}) });
  const tools = createPrivacyTools({
    userData: dir,
    structuredMemory,
    screenMemory,
    config,
    readMemory: () => ({ history: [] }),
    readBond: () => null,
    clearConversations() {},
    clearBond() {},
    captureScreen: capture,
  });
  return { dir, tools, screenMemory, getConfig: () => configValue };
}

function index(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'screen-memory.json'), 'utf8'));
}

test('a capture is stored only on request, as one 0600 JPEG with a dated entry', async (t) => {
  const f = fixture(t);
  // Building the store writes nothing: there is no capture until one is asked for.
  assert.deepEqual(f.screenMemory.list(), []);
  assert.equal(fs.existsSync(path.join(f.dir, 'screen-memory')), false);

  const result = await f.tools.captureScreen({ label: 'Réglage du clavier' });
  assert.equal(result.ok, true);
  assert.equal(result.entry.label, 'Réglage du clavier');
  assert.equal(result.entry.category, 'screen');
  assert.equal(result.entry.source, 'explicit-capture');
  assert.ok(Number.isFinite(Date.parse(result.entry.createdAt)));

  const folder = path.join(f.dir, 'screen-memory');
  const files = fs.readdirSync(folder);
  assert.equal(files.length, 1);
  assert.equal(files[0], `${result.entry.id}.jpg`);
  assert.equal(fs.statSync(path.join(folder, files[0])).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(f.dir, 'screen-memory.json')).mode & 0o777, 0o600);

  const stored = index(f.dir);
  assert.equal(stored.entries.length, 1);
  assert.equal(stored.entries[0].label, 'Réglage du clavier');
  assert.equal(stored.entries[0].bytes, fs.statSync(path.join(folder, files[0])).size);
  // The index never carries the image itself.
  assert.equal(/^[A-Za-z0-9+/]{100,}/.test(JSON.stringify(stored)), false);
  assert.equal(JSON.stringify(stored).includes(jpeg()), false);
});

test('an oversized or non-JPEG capture is refused and nothing is written', async (t) => {
  const f = fixture(t, { maxBytes: 64 });
  assert.equal((await f.screenMemory.capture({ base64: jpeg(200), label: 'trop grand' })).ok, false);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(20)]).toString('base64');
  assert.equal((await f.screenMemory.capture({ base64: png, label: 'pas un jpeg' })).ok, false);
  assert.equal((await f.screenMemory.capture({ base64: 'not base64 !!', label: '' })).ok, false);
  assert.equal((await f.screenMemory.capture({ base64: '', label: '' })).ok, false);
  assert.deepEqual(f.screenMemory.list(), []);
  assert.deepEqual(fs.existsSync(path.join(f.dir, 'screen-memory')) ? fs.readdirSync(path.join(f.dir, 'screen-memory')) : [], []);
});

test('the label is bounded and a capture without one gets a generated name', async (t) => {
  const f = fixture(t);
  const long = await f.screenMemory.capture({ base64: jpeg(), label: 'x'.repeat(200) });
  assert.equal(long.ok, true);
  assert.equal(long.entry.label.length, 80);
  const generated = await f.screenMemory.capture({ base64: jpeg() });
  assert.equal(generated.ok, true);
  assert.match(generated.entry.label, /^Capture \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test('a capture that cannot be indexed leaves no orphan picture behind', async (t) => {
  // A full disk while the index is written: the picture must not be kept where the user cannot see
  // or delete it.
  const fsx = {
    ...fs,
    writeFileSync: (target, data, options) => {
      if (String(target).endsWith('screen-memory.json.tmp')) throw new Error('disque plein');
      return fs.writeFileSync(target, data, options);
    },
  };
  const f = fixture(t, { fsx });
  const result = await f.screenMemory.capture({ base64: jpeg(), label: 'sera refusée' });
  assert.equal(result.ok, false);
  const folder = path.join(f.dir, 'screen-memory');
  assert.deepEqual(fs.existsSync(folder) ? fs.readdirSync(folder) : [], []);
});

test('a malformed index entry is ignored and its picture reported as an orphan, then deletable', async (t) => {
  const f = fixture(t);
  const captured = await f.screenMemory.capture({ base64: jpeg(), label: 'capture valide' });
  assert.equal(captured.ok, true);
  const file = `${captured.entry.id}.jpg`;
  const stored = index(f.dir);
  stored.entries[0].id = '../../etc/passwd';
  stored.entries[0].file = '../../etc/passwd.jpg';
  fs.writeFileSync(path.join(f.dir, 'screen-memory.json'), JSON.stringify(stored));

  assert.deepEqual(f.screenMemory.list(), [], 'a hand-edited entry is not trusted');
  const orphans = f.screenMemory.orphans();
  assert.equal(orphans.length, 1);
  assert.equal(orphans[0].file, file);
  assert.equal(orphans[0].orphan, true);

  const row = f.tools.inventory().find((item) => item.id === 'screen-memory');
  assert.equal(row.count, 1);
  assert.equal(row.entries[0].orphan, true);
  assert.equal(row.entries[0].createdAt, null);
  assert.equal(JSON.stringify(row).includes(jpeg()), false, 'the inventory never carries image bytes');

  const removed = f.tools.deleteEntry('screen-memory', orphans[0].id);
  assert.equal(removed.ok, true);
  assert.equal(fs.existsSync(path.join(f.dir, 'screen-memory', file)), false);
  assert.deepEqual(f.screenMemory.orphans(), []);
  assert.equal(f.tools.inventory().find((item) => item.id === 'screen-memory').count, 0);
});

test('inventory reports provenance, size and the calculated expiry of a capture', async (t) => {
  const f = fixture(t);
  await f.tools.captureScreen({ label: 'Paramètres réseau' });
  f.tools.setRetention(30, 'screen');
  const row = f.tools.inventory().find((item) => item.id === 'screen-memory');
  assert.equal(row.count, 1);
  assert.equal(row.retentionDays, 30);
  assert.ok(row.bytes > 0, 'the row reports how much the captures weigh');
  assert.ok(row.oldestAt && row.newestAt, 'the row reports the span its captures cover');
  assert.equal(row.oldestAt, row.entries[0].createdAt);
  assert.equal(row.retentionByCategory, undefined, 'the screen row does not claim memory overrides');
  const [entry] = row.entries;
  assert.equal(entry.content, 'Paramètres réseau');
  assert.equal(entry.component, 'Capture d’écran');
  assert.equal(entry.source, 'explicit-capture');
  assert.equal(entry.retentionDays, 30);
  assert.equal(entry.file, `screen-memory/${entry.file.split('/').at(-1)}`);
  assert.ok(entry.bytes > 0);
  assert.equal(entry.expiresAt, new Date(Date.parse(entry.createdAt) + 30 * DAY_MS).toISOString());
  assert.equal(f.getConfig().memoryRetentionByCategory.screen, 30);
});

test('retention previews a capture without deleting it, then expires it with a receipt', async (t) => {
  const f = fixture(t);
  const captured = await f.screenMemory.capture({
    base64: jpeg(),
    label: 'vieille capture',
    createdAt: Date.now() - 40 * DAY_MS,
  });
  assert.equal(captured.ok, true);
  const preview = f.tools.previewRetention({ days: 30, category: 'screen' });
  assert.equal(preview.ok, true);
  assert.equal(preview.total, 1);
  assert.equal(preview.byCategory.screen, 1);
  assert.equal(f.screenMemory.list().length, 1, 'a preview never deletes');

  // A memory category policy does not touch the captures.
  assert.equal(f.tools.previewRetention({ days: 30, category: 'fact' }).total, 0);

  const applied = f.tools.setRetention(30, 'screen');
  assert.equal(applied.screenExpired, 1);
  assert.equal(applied.expired, 0);
  assert.equal(applied.verified, true);
  assert.deepEqual(applied.byCategory, { screen: 1 });
  assert.equal(f.screenMemory.list().length, 0);
  assert.deepEqual(fs.readdirSync(path.join(f.dir, 'screen-memory')), []);

  const [receipt] = f.tools.receipts();
  assert.equal(receipt.operation, 'apply-retention');
  assert.equal(receipt.scope, 'memory');
  assert.deepEqual(receipt.counts, { screen: 1 });
  assert.deepEqual(receipt.files, ['screen-memory.json']);
  assert.equal(JSON.stringify(receipt).includes(jpeg()), false);
});

test('the global policy expires captures too, and an empty policy receipts nothing', async (t) => {
  const f = fixture(t);
  await f.screenMemory.capture({ base64: jpeg(), label: 'ancienne', createdAt: Date.now() - 400 * DAY_MS });
  assert.equal(f.tools.previewRetention({ days: 365 }).byCategory.screen, 1);
  const applied = f.tools.setRetention(365);
  assert.equal(applied.screenExpired, 1);
  assert.equal(applied.verified, true);
  f.tools.setRetention(30);
  assert.equal(f.tools.receipts().length, 1, 'a policy that expires nothing leaves no receipt');
});

test('deleting one capture removes its file and receipts a relative name, never the bytes', async (t) => {
  const f = fixture(t);
  const captured = await f.tools.captureScreen({ label: 'à supprimer' });
  const id = captured.entry.id;
  const result = f.tools.deleteEntry('screen-memory', id);
  assert.equal(result.ok, true);
  assert.equal(result.verified, true);
  assert.equal(fs.existsSync(path.join(f.dir, 'screen-memory', `${id}.jpg`)), false);
  const [receipt] = f.tools.receipts();
  assert.equal(receipt.operation, 'delete-entry');
  assert.equal(receipt.scope, 'screen-memory');
  assert.deepEqual(receipt.files, [`screen-memory/${id}.jpg`]);
  assert.equal(JSON.stringify(receipt).includes(jpeg()), false);
  // A stale id cannot delete anything else.
  assert.equal(f.tools.deleteEntry('screen-memory', id).ok, false);
  assert.equal(f.tools.deleteEntry('screen-memory', 'orphan:../../secret.jpg').ok, false);
});

test('clearing the screen memory removes every picture, including orphans, and verifies', async (t) => {
  const f = fixture(t);
  await f.screenMemory.capture({ base64: jpeg(), label: 'une' });
  await f.screenMemory.capture({ base64: jpeg(), label: 'deux' });
  fs.writeFileSync(path.join(f.dir, 'screen-memory', '01234567-aaaa-bbbb-cccc-0123456789ab.jpg'), Buffer.concat([JPEG_HEAD, Buffer.alloc(8)]));
  assert.equal(f.screenMemory.orphans().length, 1);

  const cleared = f.tools.clearCategory('screen-memory');
  assert.equal(cleared.ok, true);
  assert.equal(cleared.verified, true);
  assert.equal(cleared.removed, 3);
  assert.deepEqual(fs.readdirSync(path.join(f.dir, 'screen-memory')), []);
  const [receipt] = f.tools.receipts();
  assert.equal(receipt.operation, 'clear-category');
  assert.deepEqual(receipt.counts, { 'screen-memory': 3 });
  assert.ok(receipt.files.length === 3);
  assert.ok(receipt.files.every((name) => name.startsWith('screen-memory/') && !path.isAbsolute(name)));
});

test('the full purge counts the captures and removes their folder', async (t) => {
  const f = fixture(t);
  await f.tools.captureScreen({ label: 'capture' });
  const result = f.tools.purgeAll();
  assert.equal(result.ok, true);
  assert.equal(result.verified, true);
  assert.deepEqual(fs.readdirSync(f.dir), ['purge-receipts.json']);
  assert.equal(result.receipt.file, 'purge-receipts.json');
  const [receipt] = f.tools.receipts();
  assert.equal(receipt.counts.screen, 1);
  assert.ok(receipt.files.includes('screen-memory'));
  assert.ok(receipt.files.includes('screen-memory.json'));
  assert.equal(JSON.stringify(receipt).includes(jpeg()), false);
});

test('a permission refusal or an empty frame stores nothing and says why', async (t) => {
  const denied = fixture(t, {
    capture: async () => {
      const error = new Error('Autorisez Capri dans Réglages Système > Confidentialité et sécurité.');
      error.code = 'screen_permission_denied';
      throw error;
    },
  });
  const refused = await denied.tools.captureScreen({ label: '' });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'screen_permission_denied');
  assert.match(refused.error, /Confidentialité/);
  assert.equal(fs.existsSync(path.join(denied.dir, 'screen-memory')), false);

  const empty = fixture(t, { capture: async () => null });
  const none = await empty.tools.captureScreen({ label: '' });
  assert.equal(none.ok, false);
  assert.equal(none.code, 'no-picture');
  assert.equal(fs.existsSync(path.join(empty.dir, 'screen-memory')), false);
});

test('nothing captures on its own: the vision flow and this module hold no timer', () => {
  const root = path.join(__dirname, '..');
  const eyes = fs.readFileSync(path.join(root, 'src/renderer/js/eyes.js'), 'utf8');
  for (const forbidden of ['screenMemory', 'captureScreen', 'screen-memory']) {
    assert.equal(eyes.includes(forbidden), false, `the periodic vision flow must not reach ${forbidden}`);
  }
  const capture = fs.readFileSync(path.join(root, 'src/main/screen.js'), 'utf8');
  assert.equal(capture.includes('screen-memory'), false, 'the capture service never writes the store');
  const store = fs.readFileSync(path.join(root, 'src/main/screen-memory.js'), 'utf8');
  assert.equal(/setInterval|setTimeout/.test(store), false, 'the store schedules nothing');
});
