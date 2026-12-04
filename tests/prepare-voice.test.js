'use strict';

// Her preparation window, the main-process side of the short first-run voice screen (A1): one
// screen, three choices, and the advanced settings one button away. What each choice writes to her
// config is asserted here, with the real createPrepare and a stand-in for the preparation itself.
//   node --test tests/prepare-voice.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { createPrepare } = require('../src/main/prepare.js');

function world({ cfg = {}, plan = {} } = {}) {
  const handlers = new Map();
  const listeners = new Map();
  const ipcMain = { handle: (c, fn) => handlers.set(c, fn), on: (c, fn) => listeners.set(c, fn) };
  const config = { value: { ...cfg }, load() { return this.value; } };
  const updates = [];
  const updateConfig = (patch) => { updates.push(patch); Object.assign(config.value, patch); return config.value; };
  const prov = new EventEmitter();
  Object.assign(prov, {
    running: false, job: null, runs: 0,
    snapshot: () => ({ running: false, steps: [], plan }),
    run() { prov.runs += 1; return Promise.resolve(); },
    cancel() {},
    report: () => 'the report',
  });
  const chatterbox = new EventEmitter();
  const ollamaHost = new EventEmitter();
  const piper = new EventEmitter();
  const opened = { voice: 0, ai: 0 };
  const prepare = createPrepare({
    BrowserWindow: null, ipcMain, dialog: { showOpenDialog: async () => ({ canceled: true }) },
    shell: { openExternal() {} }, clipboard: { writeText() {} },
    provision: prov, config, updateConfig, lang: () => 'fr',
    ollamaHost, chatterbox, piper,
    openAiTab: () => { opened.ai += 1; },
    openVoiceTab: () => { opened.voice += 1; },
    voiceReport: () => ({ engine: 'piper', state: 'ready', usable: true, fallback: null, errors: [] }),
    isHubOpen: () => false,
    protocolUrl: 'capri://app/src/renderer/prepare.html',
  });
  return { prepare, updates, prov, opened, call: (c, ...a) => handlers.get(c)({}, ...a) };
}

test('the first-run voice screen is offered until a voice is picked, then it stays gone', async () => {
  const w = world();
  const first = await w.call('prepare:state');
  assert.equal(first.voice.first, true);
  assert.equal(first.voice.engine, 'system');

  const chosen = world({ cfg: { voiceFirstDone: true, ttsEngine: 'piper' } });
  const state = await chosen.call('prepare:state');
  assert.equal(state.voice.first, false);
  assert.equal(state.voice.engine, 'piper');
});

test('the free choice is the system voice: no download, and the screen does not ask again', async () => {
  const w = world();
  const res = await w.call('prepare:voice', 'local');
  assert.deepEqual(res, { ok: true, engine: 'system' });
  assert.deepEqual(w.updates[0], { ttsEngine: 'system', voiceMode: 'chat', voiceFirstDone: true });
  assert.equal(w.prov.runs, 1, 'the preparation runs again with the new voice');
});

test('the model on this PC is the one the preparation already planned for its hardware', async () => {
  const plain = world({ plan: { piper: true } });
  assert.deepEqual(await plain.call('prepare:voice', 'own'), { ok: true, engine: 'piper' });
  assert.equal(plain.updates[0].ttsEngine, 'piper');
  assert.equal(plain.updates[0].voiceFirstDone, true);

  const strong = world({ plan: { piper: false } });
  assert.deepEqual(await strong.call('prepare:voice', 'own'), { ok: true, engine: 'chatterbox' });
  assert.equal(strong.updates[0].ttsEngine, 'chatterbox');
});

test('the cloud choice and the advanced settings open her voice settings, and change nothing by itself', async () => {
  const w = world();
  assert.deepEqual(await w.call('prepare:voice', 'cloud'), { ok: true, where: 'voice' });
  assert.deepEqual(await w.call('prepare:voice', 'advanced'), { ok: true, where: 'voice' });
  assert.equal(w.opened.voice, 2);
  assert.equal(w.updates.length, 0, 'a key goes in there, in her voice settings');
  assert.equal(w.prov.runs, 0);
});

test('a choice the page invents is refused, and a copy of the report carries the voice line', async () => {
  const w = world();
  assert.deepEqual(await w.call('prepare:voice', 'everything'), { ok: false, error: 'invalid' });
  const report = await w.call('prepare:report');
  assert.match(report, /^the report/);
  assert.match(report, /voice: engine=piper; state=ready/);
});
