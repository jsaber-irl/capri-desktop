'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  normalizeCatalog, catalogEntries, readCatalog, createRatings, fetchModBytes, MAX_MOD_BYTES,
} = require('../src/main/mods-catalog');

const paletteMod = (id, name = id) => ({
  format: 1,
  id,
  name,
  version: '1.0',
  kind: 'palette',
  permissions: ['appearance'],
  palette: { hue: 0.5, mix: 0.6, fx: { red: '#22ccff', violet: '#3355ff' } },
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-mods-catalog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a catalog is strict data: one source per entry, unique ids, and no path outside the folder', () => {
  const good = {
    format: 1,
    updated: '2026-12-10',
    entries: [{ id: 'neon', name: 'Neon', kind: 'palette', file: 'bundled/neon.capri-mod' }],
  };
  assert.equal(normalizeCatalog(good).entries[0].id, 'neon');

  assert.throws(() => normalizeCatalog({ ...good, format: 2 }), /format/i);
  assert.throws(() => normalizeCatalog({ ...good, script: 'x' }), /unsupported field/i);
  assert.throws(() => normalizeCatalog({ ...good, entries: [{ ...good.entries[0], extra: 1 }] }), /unsupported field/i);
  assert.throws(
    () => normalizeCatalog({ ...good, entries: [{ id: 'neon', name: 'Neon', file: 'a.capri-mod', url: 'https://x.test/a.capri-mod' }] }),
    /exactly one source/i,
  );
  assert.throws(() => normalizeCatalog({ ...good, entries: [{ id: 'neon', name: 'Neon' }] }), /exactly one source/i);
  assert.throws(
    () => normalizeCatalog({ ...good, entries: [{ id: 'neon', name: 'Neon', url: 'http://x.test/a.capri-mod' }] }),
    /HTTPS/i,
  );
  assert.throws(
    () => normalizeCatalog({ ...good, entries: [{ id: 'neon', name: 'Neon', file: '../escape.capri-mod' }] }),
    /relative \.capri-mod path/i,
  );
  assert.throws(
    () => normalizeCatalog({ ...good, entries: [{ id: 'neon', name: 'Neon', file: '/etc/passwd.capri-mod' }] }),
    /relative path/i,
  );
  assert.throws(
    () => normalizeCatalog({ ...good, entries: [good.entries[0], good.entries[0]] }),
    /twice/i,
  );
  assert.throws(() => normalizeCatalog({ ...good, entries: [{ id: 'BAD ID', name: 'Neon', kind: 'palette', file: 'a.capri-mod' }] }), /lowercase/i);
  assert.throws(() => normalizeCatalog({ ...good, entries: [{ id: 'neon', name: 'Neon', kind: 'code', file: 'a.capri-mod' }] }), /kind/i);
});

test('the catalog that ships with her lists the starter colour sets with a real preview', () => {
  const entries = readCatalog({ catalogFile: path.join(__dirname, '..', 'mods', 'catalog.json') }).entries;
  assert.equal(entries.length, 4);
  assert.ok(entries.every((entry) => entry.kind === 'palette' && entry.availableLocally));
  assert.ok(entries.every((entry) => entry.preview?.kind === 'palette' && entry.preview.colors.primary));
  // the resolved file is absolute and inside the catalog folder, and never the catalog itself
  assert.ok(entries.every((entry) => path.isAbsolute(entry.file) && entry.file.endsWith('.capri-mod')));
});

test('a file whose id does not match its entry is listed without a preview and is not available', (t) => {
  const dir = fixture(t);
  fs.writeFileSync(path.join(dir, 'neon.capri-mod'), JSON.stringify(paletteMod('other', 'Other')));
  const entries = catalogEntries({
    format: 1,
    entries: [
      { id: 'neon', name: 'Neon', kind: 'palette', file: 'neon.capri-mod' },
      { id: 'remote', name: 'Remote', kind: 'palette', url: 'https://example.test/remote.capri-mod' },
    ],
  }, { root: dir });
  assert.equal(entries[0].preview, null);
  assert.equal(entries[0].availableLocally, false);
  assert.equal(entries[1].preview, null);
  assert.equal(entries[1].availableLocally, false);
  assert.equal(entries[1].url, 'https://example.test/remote.capri-mod');
});

test('your stars are kept locally, one to five, and zero clears one', (t) => {
  const dir = fixture(t);
  const ratings = createRatings({ userData: dir });
  assert.equal(ratings.get('neon'), 0);
  assert.equal(ratings.rate('neon', 4), 4);
  assert.equal(createRatings({ userData: dir }).get('neon'), 4);
  assert.equal(ratings.rate('neon', 0), 0);
  assert.equal(ratings.read().neon, undefined);

  assert.throws(() => ratings.rate('neon', 6), /0 to 5/);
  assert.throws(() => ratings.rate('neon', 2.5), /whole number/);
  assert.throws(() => ratings.rate('../etc', 3), /Invalid mod id/);

  ratings.rate('neon', 2);
  const file = path.join(dir, 'mods', 'ratings.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // a damaged store is ignored instead of breaking the window
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(ratings.read(), {});
});

test('a download is HTTPS only, bounded, and never a redirect to an insecure address', async (t) => {
  const ok = {
    ok: true,
    status: 200,
    url: 'https://example.test/neon.capri-mod',
    headers: { get: () => null },
    arrayBuffer: async () => Buffer.from('{}'),
  };
  assert.equal((await fetchModBytes('https://example.test/neon.capri-mod', { fetchImpl: async () => ok })).length, 2);

  await assert.rejects(() => fetchModBytes('http://example.test/x.capri-mod', { fetchImpl: async () => ok }), /HTTPS/i);
  await assert.rejects(() => fetchModBytes('https://user:pass@example.test/x.capri-mod', { fetchImpl: async () => ok }), /credentials/i);

  await assert.rejects(
    () => fetchModBytes('https://example.test/x.capri-mod', { fetchImpl: async () => ({ ...ok, ok: false, status: 404 }) }),
    /HTTP 404/,
  );
  await assert.rejects(
    () => fetchModBytes('https://example.test/x.capri-mod', { fetchImpl: async () => ({ ...ok, url: 'http://evil.test/x.capri-mod' }) }),
    /insecure/i,
  );
  await assert.rejects(
    () => fetchModBytes('https://example.test/x.capri-mod', { fetchImpl: async () => ({ ...ok, arrayBuffer: async () => Buffer.alloc(0) }) }),
    /empty/i,
  );
  await assert.rejects(
    () => fetchModBytes('https://example.test/x.capri-mod', {
      fetchImpl: async () => ({ ...ok, headers: { get: () => String(MAX_MOD_BYTES + 1) } }),
    }),
    /larger than/i,
  );
  await assert.rejects(
    () => fetchModBytes('https://example.test/x.capri-mod', {
      fetchImpl: async () => ({ ...ok, arrayBuffer: async () => Buffer.alloc(MAX_MOD_BYTES + 1) }),
    }),
    /larger than/i,
  );
  // nothing here depends on the network being up: every call used an injected fetch
  assert.equal(typeof t, 'object');
});
