'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { journalExport, journalFileName, MAX_ENTRIES } = require('../src/main/action-journal-export');
const { createActionJournalWindow } = require('../src/main/action-journal-window');

const entry = {
  at: 1764612000000,
  kind: 'click',
  origin: 'confirmation',
  target: 'Enregistrer',
  outcome: 'executed',
  reason: '',
};

test('an export carries the journal fields and the export date', () => {
  const payload = journalExport([entry], { now: 1764612060000 });
  assert.equal(payload.format, 'capri-action-journal');
  assert.equal(payload.version, 1);
  assert.equal(payload.exportedAt, new Date(1764612060000).toISOString());
  assert.deepEqual(payload.entries, [entry]);
});

test('an export drops anything the guard does not write', () => {
  const payload = journalExport([{ ...entry, typed: 'secret', path: '/Users/me/private.txt' }]);
  assert.deepEqual(payload.entries[0], entry);
  assert.equal('typed' in payload.entries[0], false);
  assert.equal('path' in payload.entries[0], false);
});

test('an export is bounded and tolerates a malformed journal', () => {
  const many = Array.from({ length: MAX_ENTRIES + 20 }, (_, index) => ({ ...entry, target: `cible ${index}` }));
  const payload = journalExport(many);
  assert.equal(payload.entries.length, MAX_ENTRIES);
  assert.equal(payload.entries.at(-1).target, `cible ${MAX_ENTRIES + 19}`);
  assert.deepEqual(journalExport(null).entries, []);
  assert.deepEqual(journalExport([null]).entries[0], {
    at: 0, kind: '', origin: '', target: '', outcome: '', reason: '',
  });
});

test('the suggested file name carries the local date and stays a JSON file', () => {
  const name = journalFileName(new Date(2026, 11, 2, 23, 30).getTime());
  assert.equal(name, 'capri-journal-actions-2026-12-02.json');
  assert.match(name, /\.json$/);
});

function journalHarness({ dialogResult, entries = [entry] } = {}) {
  const handlers = new Map();
  const writings = [];
  const modes = [];
  const shown = [];
  class FakeWindow {
    constructor() {
      this.webContents = { mainFrame: {} };
      this.shown = false;
      FakeWindow.instances.push(this);
    }
    loadURL() {}
    once() {}
    on() {}
    isDestroyed() { return false; }
    show() { this.shown = true; }
    focus() {}
    close() {}
  }
  const service = createActionJournalWindow({
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    preload: 'journal-preload.js',
    entries: () => entries,
    dialog: { showSaveDialog: async (_win, options) => { shown.push(options); return dialogResult; } },
    documentsPath: () => '/Users/me/Documents',
    now: () => new Date(2026, 11, 2).getTime(),
    fsx: {
      writeFileSync: (target, body, options) => { writings.push([target, body, options]); },
      chmodSync: (target, mode) => { modes.push([target, mode]); },
    },
  });
  FakeWindow.instances = [];
  service.show();
  const win = FakeWindow.instances[0];
  const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  return { handlers, writings, modes, shown, service, event };
}

test('the journal export writes the selected JSON file with private permissions', async () => {
  const { handlers, writings, modes, event } = journalHarness({ dialogResult: { canceled: false, filePath: '/tmp/journal' } });
  const result = await handlers.get('action-journal:export')(event);
  assert.equal(result.ok, true);
  assert.equal(result.path, '/tmp/journal.json');
  assert.equal(result.count, 1);
  assert.equal(writings.length, 1);
  assert.deepEqual(writings[0][2], { mode: 0o600 });
  assert.deepEqual(JSON.parse(writings[0][1]).entries, [entry]);
  assert.deepEqual(modes, [['/tmp/journal.json', 0o600]]);
});

test('an untrusted sender and a canceled dialog write nothing', async () => {
  const { handlers, writings, shown } = journalHarness({ dialogResult: { canceled: true } });
  assert.equal((await handlers.get('action-journal:export')({ sender: {}, senderFrame: {} })).ok, false);
  assert.equal(shown.length, 0, 'the untrusted sender never reaches the dialog');
  const trusted = journalHarness({ dialogResult: { canceled: true } });
  const result = await trusted.handlers.get('action-journal:export')(trusted.event);
  assert.equal(result.canceled, true);
  assert.equal(trusted.writings.length, 0);
});
