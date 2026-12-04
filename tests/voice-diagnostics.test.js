'use strict';

// Her voice's memory of itself (voice-diagnostics.js): what it writes down, what it refuses to
// write down, and the voice it offers when the picked engine cannot speak. Plus the two renderer
// behaviours that live on the same failure path: the bounded wait for an engine to start, and the
// barge-in that drops the rest of a line instead of resuming it later.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const {
  createVoiceDiagnostics, voiceDiagnosticsText, engineStates, fallbackFor, measureDirs, FILE, MAX_ERRORS,
} = require('../src/main/voice-diagnostics');
const { collectDiagnostics, diagnosticsText } = require('../src/main/diagnostics');

const load = (file) => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', file)).href);

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'capri-voice-'));
}

test('a made line is written down as its duration and its speed, never as its text', () => {
  const dir = tmpdir();
  let now = 1000;
  const diag = createVoiceDiagnostics({ userData: dir, clock: () => (now += 100) });

  diag.recordAttempt({ engine: 'piper', ms: 400, ok: true, chars: 80, text: 'a line nobody may keep' });
  const last = diag.lastGeneration();
  assert.equal(last.engine, 'piper');
  assert.equal(last.ms, 400);
  assert.equal(last.chars, 80);
  assert.equal(last.charsPerSecond, 200);

  const raw = fs.readFileSync(path.join(dir, FILE), 'utf8');
  assert.doesNotMatch(raw, /nobody may keep/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, FILE)).mode & 0o777, 0o600);
});

test('repairable failures are kept as codes, newest first, and bounded', () => {
  const dir = tmpdir();
  const diag = createVoiceDiagnostics({ userData: dir });
  for (let i = 0; i < MAX_ERRORS + 5; i += 1) {
    diag.recordAttempt({ engine: 'chatterbox', ms: 12, ok: false, code: i % 2 ? 'timeout' : 'model' });
  }
  const kept = diag.errors();
  assert.equal(kept.length, MAX_ERRORS);
  assert.equal(kept[0].code, 'model', 'the newest failure comes first');
  assert.ok(kept.every((entry) => entry.engine === 'chatterbox'));
  // A code the table does not know is not a message: it is kept as `unknown`.
  diag.recordError({ engine: 'openai', code: 'Traceback (most recent call last): C:\\secret\\path' });
  assert.equal(diag.errors()[0].code, 'unknown');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, FILE), 'utf8'), /secret/);
});

test('a download is recorded as bytes per second', () => {
  const dir = tmpdir();
  const diag = createVoiceDiagnostics({ userData: dir });
  diag.recordDownload({ engine: 'piper', what: 'voice', bytes: 2 * 1024 * 1024, ms: 2000 });
  const last = diag.lastDownload();
  assert.equal(last.engine, 'piper');
  assert.equal(last.what, 'voice');
  assert.equal(last.bytesPerSecond, 1048576);
  assert.equal(diag.recordDownload({ engine: 'piper', bytes: 0, ms: 10 }), null, 'nothing downloaded, nothing kept');
});

test('the report says whether the picked engine can speak, and which voice would instead', () => {
  const dir = tmpdir();
  const diag = createVoiceDiagnostics({ userData: dir });
  diag.recordAttempt({ engine: 'chatterbox', ms: 20, ok: false, code: 'model' });

  const broken = diag.report({
    cfg: { ttsEngine: 'chatterbox' },
    piper: { phase: 'ready', voice: 'fr_FR-siwis-medium' },
    chatterbox: { phase: 'failed', device: 'cuda' },
    cacheDirs: [],
  });
  assert.equal(broken.engine, 'chatterbox');
  assert.equal(broken.usable, false);
  assert.equal(broken.state, 'error');
  assert.deepEqual(broken.fallback, { engine: 'piper' });
  assert.equal(broken.errors[0].code, 'model');
  const states = Object.fromEntries(broken.engines.map((e) => [e.id, e.state]));
  assert.equal(states.system, 'ready');
  assert.equal(states.piper, 'ready');
  assert.equal(states.openai, 'nokey');
  assert.equal(states.custom, 'nourl');

  const cloud = diag.report({ cfg: { ttsEngine: 'openai' }, keys: { openai: 'sk-not-here' }, cacheDirs: [] });
  assert.equal(cloud.usable, true);
  assert.deepEqual(cloud.fallback, { engine: 'system' }, 'a working engine still names the voice that would replace it');
  assert.equal(diag.report({ cfg: { ttsEngine: 'system' }, cacheDirs: [] }).fallback, null);
});

test('the fallback order never offers a voice that cannot speak, and system is the last one', () => {
  const states = engineStates({ cfg: {}, piper: { phase: 'failed' }, chatterbox: { phase: 'off' } });
  assert.equal(fallbackFor(states, 'chatterbox').engine, 'system');
  assert.equal(fallbackFor(states, 'openai').engine, 'system');
  assert.equal(fallbackFor(states, 'system'), null);
  const withPiper = engineStates({ piper: { phase: 'ready' } });
  assert.equal(fallbackFor(withPiper, 'chatterbox').engine, 'piper');
  assert.equal(fallbackFor(withPiper, 'piper').engine, 'system');
});

test('a cache is measured by walking it, bounded, and a missing folder is simply empty', () => {
  const dir = tmpdir();
  fs.mkdirSync(path.join(dir, 'voices', 'nested'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'piper.exe'), Buffer.alloc(100));
  fs.writeFileSync(path.join(dir, 'voices', 'fr.onnx'), Buffer.alloc(250));
  fs.writeFileSync(path.join(dir, 'voices', 'nested', 'en.onnx'), Buffer.alloc(50));
  const measured = measureDirs([dir, path.join(dir, 'gone')]);
  assert.equal(measured.files, 3);
  assert.equal(measured.bytes, 400);
  assert.equal(measured.path, dir);
  assert.deepEqual(measureDirs([]), { path: '', bytes: 0, files: 0 });
});

test('the diagnostics report carries the voice line, as codes, and no path', () => {
  const dir = tmpdir();
  const diag = createVoiceDiagnostics({ userData: dir });
  diag.recordAttempt({ engine: 'piper', ms: 250, ok: true, chars: 50 });
  diag.recordError({ engine: 'piper', code: 'timeout' });
  const voice = diag.report({
    cfg: { ttsEngine: 'piper', voiceMode: 'chat' },
    piper: { phase: 'failed' },
    cacheDirs: [dir],
  });

  const report = collectDiagnostics({ cfg: { provider: 'ollama', voiceMode: 'chat', ttsEngine: 'piper' }, platform: 'linux', voice });
  const check = report.checks.find((c) => c.id === 'voice');
  assert.equal(check.enabled, true);
  assert.equal(check.status, 'error');
  assert.match(check.detail, /engine=piper/);
  assert.match(check.detail, /fallback=system/);
  assert.match(check.detail, /errors=1/);
  const text = diagnosticsText(report);
  assert.match(text, /voice: error/);
  assert.doesNotMatch(text, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no cache path in the report');

  const voiceText = voiceDiagnosticsText(voice);
  assert.match(voiceText, /fallback=system/);
  assert.match(voiceText, /timeout\/piper/);
  assert.doesNotMatch(voiceText, new RegExp(dir.slice(0, 12)));
});

test('a voice engine that does not start is a bounded wait, not a silence', async () => {
  const { Speech, TTS_START_TIMEOUT_MS } = await load('speech.js');
  assert.ok(TTS_START_TIMEOUT_MS >= 5000 && TTS_START_TIMEOUT_MS <= 60000);
  const errors = [];
  const offers = [];
  const speech = new Speech({ voice: { speaking: false, volume: 0.7, master: null }, host: { ttsSpeak: () => new Promise(() => {}) } });
  speech.startTimeout = 30; // (a test does not wait fifteen seconds)
  speech.onError = (error, code) => errors.push(code);
  speech.onOffer = (offer) => offers.push(offer);
  speech.mode = 'chat';
  speech.engine = 'openai';
  const token = {};
  speech.current = token;
  const said = await speech.cloud('hello', 'calm', token);
  assert.equal(said, false, 'the cloud voice did not speak: the system voice takes over');
  assert.deepEqual(errors, ['timeout']);
  assert.deepEqual(offers, [], 'no fallback was named by the main process in this call');
});

test('a failure that names a fallback offers it, and only the first voice is said out loud', async () => {
  const { Speech } = await load('speech.js');
  let spoken = 0;
  const oldUtterance = globalThis.SpeechSynthesisUtterance;
  const oldSynthesis = globalThis.speechSynthesis;
  try {
    globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    globalThis.speechSynthesis = { getVoices: () => [], speak: () => { spoken += 1; }, cancel: () => {} };
    const speech = new Speech({ voice: { speaking: false, volume: 0.7, master: null }, host: {} });
    speech.mode = 'chat';
    speech.lang = 'fr';
    const offers = [];
    speech.onOffer = (offer) => offers.push(offer);
    speech.offerFallback('nokey', { engine: 'piper' });
    speech.offerFallback('nokey', { engine: 'piper' });
    assert.deepEqual(offers, [{ engine: 'piper', code: 'nokey' }, { engine: 'piper', code: 'nokey' }]);
    assert.equal(spoken, 1, 'said once, not on every failed line');
    speech.offerFallback('nokey', { engine: 'system' });
    assert.equal(offers.length, 2, 'her own voice is never offered as a fallback for itself');
  } finally {
    globalThis.SpeechSynthesisUtterance = oldUtterance;
    globalThis.speechSynthesis = oldSynthesis;
  }
});

test('a barge-in stops her at once and says the line was dropped', async () => {
  const { Speech } = await load('speech.js');
  const speech = new Speech({ voice: { speaking: false, volume: 0.7, master: null }, host: {} });
  const reasons = [];
  speech.onInterrupted = (reason) => reasons.push(reason);
  const token = {};
  speech.current = token;
  speech.voice.speaking = true;
  speech.stop('barge-in');
  assert.equal(speech.speaking, false);
  assert.deepEqual(reasons, ['barge-in']);
  speech.current = token; // a plain stop (another line) does not claim an interruption
  speech.stop();
  assert.deepEqual(reasons, ['barge-in']);
});

test('talking over her while she speaks starts your turn instead of being ignored', async () => {
  const { Ears } = await load('ears.js');
  const calls = [];
  const ears = new Ears({
    host: {},
    capri: {},
    panel: { say: () => {} },
    voice: {},
    brain: { lang: 'en' },
    speech: { stop: (reason) => calls.push(['stop', reason]) },
  });
  ears.speaking = true;
  ears.recording = true; // (a turn already open: it goes on listening)
  ears.onState = (state) => calls.push(['state', state]);
  let barges = 0;
  ears.onBargeIn = () => { barges += 1; };
  ears.bargeIn();
  assert.deepEqual(calls[0], ['stop', 'barge-in']);
  assert.equal(barges, 1);
  assert.equal(ears.speaking, false);
  assert.deepEqual(calls[1], ['state', 'listening']);
});
