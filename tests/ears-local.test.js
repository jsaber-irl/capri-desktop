'use strict';

// Her ears, on this computer (ears-local.js): the model catalog, the folder that holds the models,
// the Automatic picker, the command line of the tool, and one recording turned into words.
//   npm run test:ears-local

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ears = require('../src/main/ears-local.js');

// One model folder as sherpa ships it: the tokens and the .onnx files, named like the real ones.
function modelFolder(root, id, files) {
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { recursive: true });
  for (const name of files) fs.writeFileSync(path.join(dir, name), 'x');
  return dir;
}

function parakeet(root, id) {
  return modelFolder(root, id, ['tokens.txt', 'encoder-epoch-99-avg-1.onnx', 'decoder-epoch-99-avg-1.onnx', 'joiner-epoch-99-avg-1.onnx']);
}

function sensevoice(root, id) {
  return modelFolder(root, id, ['tokens.txt', 'model.int8.onnx']);
}

function temp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'capri-ears-'));
}

test('every model she knows has an id, a kind, its languages and a name', () => {
  assert.ok(ears.MODELS.length >= 3);
  for (const model of ears.MODELS) {
    assert.ok(model.id && model.name, `${model.id} is named`);
    assert.ok(['parakeet', 'sensevoice'].includes(model.kind), `${model.id} has a known kind`);
    assert.ok(Array.isArray(model.langs) && model.langs.length > 0, `${model.id} has languages`);
    for (const code of model.langs) assert.match(code, /^[a-z]{2,3}$/);
  }
  assert.ok(Object.isFrozen(ears.MODELS));
  assert.equal(ears.MODELS_DIR, 'ears-models');
  assert.equal(ears.modelsDir('/home/you/.capri'), path.join('/home/you/.capri', 'ears-models'));
  assert.match(ears.INSTALL_HINT, /sherpa-onnx/);
});

test('the folder scan finds a complete model and skips a broken one', () => {
  const root = temp();
  try {
    parakeet(root, 'parakeet-en');
    modelFolder(root, 'half-a-model', ['tokens.txt']); // no .onnx: not usable
    fs.writeFileSync(path.join(root, 'loose.onnx'), 'x');
    const found = ears.scanModels(root);
    assert.deepEqual(found.map((model) => model.id), ['parakeet-en']);
    assert.ok(found[0].files.includes('tokens.txt'));
    assert.deepEqual(ears.scanModels(path.join(root, 'nowhere')), [], 'a missing folder is not an error');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a folder name tells her which family it is', () => {
  assert.equal(ears.familyOf('parakeet-en').kind, 'parakeet');
  assert.equal(ears.familyOf('sensevoice').kind, 'sensevoice');
  assert.equal(ears.kindOf('sherpa-onnx-nemo-parakeet-tdt-0.6b-v3'), 'parakeet', 'the real release folder name');
  assert.equal(ears.familyOf('whisper-base'), null);
  assert.deepEqual(ears.langsOf('unknown'), []);
});

test('Automatic picks the narrow model for English and the wide one for Russian', () => {
  const root = temp();
  try {
    parakeet(root, 'parakeet-en');
    parakeet(root, 'parakeet-multi');
    sensevoice(root, 'sensevoice');
    const en = ears.resolveModel({ lang: 'en', dir: root });
    assert.equal(en.ok, true);
    assert.equal(en.id, 'parakeet-en', 'the English-only model wins for English');
    assert.equal(en.auto, true);
    const ru = ears.resolveModel({ lang: 'ru', dir: root });
    assert.equal(ru.id, 'parakeet-multi');
    const ja = ears.resolveModel({ lang: 'ja', dir: root });
    assert.equal(ja.id, 'sensevoice');
    assert.equal(ja.kind, 'sensevoice');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a model you picked by name wins, and a name that is gone falls back to Automatic', () => {
  const root = temp();
  try {
    parakeet(root, 'parakeet-en');
    parakeet(root, 'parakeet-multi');
    const picked = ears.resolveModel({ lang: 'en', model: 'parakeet-multi', dir: root });
    assert.equal(picked.id, 'parakeet-multi');
    assert.equal(picked.auto, false);
    const gone = ears.resolveModel({ lang: 'en', model: 'sensevoice', dir: root });
    assert.equal(gone.id, 'parakeet-en');
    assert.equal(gone.auto, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('with nothing installed she says so instead of guessing', () => {
  const empty = temp();
  const other = temp();
  try {
    const none = ears.resolveModel({ lang: 'en', dir: empty });
    assert.equal(none.ok, false);
    assert.equal(none.code, 'nomodel');
    parakeet(other, 'parakeet-en');
    const noLanguage = ears.resolveModel({ lang: 'ru', dir: other });
    assert.equal(noLanguage.ok, false);
    assert.equal(noLanguage.code, 'nolanguage', 'installed, but it does not hear Russian');
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
    fs.rmSync(other, { recursive: true, force: true });
  }
});

test('the command line of the tool follows the model family', () => {
  const root = temp();
  try {
    const p = parakeet(root, 'parakeet-en');
    const args = ears.cliArgs({ dir: p, kind: 'parakeet', wav: '/tmp/a.wav', threads: 3 });
    assert.deepEqual(args, [
      `--tokens=${path.join(p, 'tokens.txt')}`,
      `--encoder=${path.join(p, 'encoder-epoch-99-avg-1.onnx')}`,
      `--decoder=${path.join(p, 'decoder-epoch-99-avg-1.onnx')}`,
      `--joiner=${path.join(p, 'joiner-epoch-99-avg-1.onnx')}`,
      '--num-threads=3',
      '/tmp/a.wav',
    ]);
    fs.rmSync(path.join(p, 'joiner-epoch-99-avg-1.onnx'));
    assert.equal(ears.cliArgs({ dir: p, kind: 'parakeet', wav: '/tmp/a.wav' }), null, 'no joiner, no run');
    const s = sensevoice(root, 'sensevoice');
    const sv = ears.cliArgs({ dir: s, kind: 'sensevoice', wav: '/tmp/a.wav' });
    assert.deepEqual(sv, [
      `--sensevoice-model=${path.join(s, 'model.int8.onnx')}`,
      `--tokens=${path.join(s, 'tokens.txt')}`,
      '--num-threads=2',
      '/tmp/a.wav',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the words come out of the tool’s last result line', () => {
  assert.equal(ears.parseOutput('{"text": " hello world"}\n'), 'hello world');
  assert.equal(ears.parseOutput('noise\n{"text": "▁капри ▁открой ▁спотифай"}\nmore noise\n'), 'капри открой спотифай');
  assert.equal(ears.parseOutput('{"text": ""}'), '');
  assert.equal(ears.parseOutput('nothing here'), '');
  assert.equal(ears.parseOutput('{"text": "she said \\"hi\\""}'), 'she said "hi"');
  assert.equal(ears.parseOutput(''), '');
});

test('one recording goes through a local process, and its text comes back', async () => {
  const root = temp();
  try {
    parakeet(root, 'parakeet-en');
    const wav = path.join(root, 'speech.wav');
    fs.writeFileSync(wav, 'x');
    const tool = path.join(root, 'fake-tool.js');
    fs.writeFileSync(tool, 'process.stdout.write(JSON.stringify({ text: " ▁hello ▁there" }) + "\\n");\n');
    const text = await ears.transcribe({
      dir: root, wav, lang: 'en',
      spawn: (bin, args, options) => spawn(process.execPath, [tool, ...args], options),
    });
    assert.equal(text, 'hello there');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a missing recording, a missing model and a failing tool each say why', async () => {
  const root = temp();
  const empty = temp();
  try {
    parakeet(root, 'parakeet-en');
    await assert.rejects(
      ears.transcribe({ dir: root, wav: path.join(root, 'gone.wav'), lang: 'en' }),
      (err) => err.code === 'noaudio',
    );
    await assert.rejects(
      ears.transcribe({ dir: empty, wav: path.join(root, 'gone.wav'), lang: 'en' }),
      (err) => err.code === 'nomodel',
    );
    const wav = path.join(root, 'speech.wav');
    fs.writeFileSync(wav, 'x');
    const bad = path.join(root, 'bad-tool.js');
    fs.writeFileSync(bad, 'process.stderr.write("model file unreadable"); process.exit(2);\n');
    await assert.rejects(
      ears.transcribe({
        dir: root, wav, lang: 'en',
        spawn: (bin, args, options) => spawn(process.execPath, [bad, ...args], options),
      }),
      (err) => err.code === 'failed' && /model file unreadable/.test(err.message),
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test('a process that never answers is stopped and reported', async () => {
  const root = temp();
  try {
    parakeet(root, 'parakeet-en');
    const wav = path.join(root, 'speech.wav');
    fs.writeFileSync(wav, 'x');
    const slow = path.join(root, 'slow-tool.js');
    fs.writeFileSync(slow, 'setTimeout(() => {}, 8000);\n');
    await assert.rejects(
      ears.transcribe({
        dir: root, wav, lang: 'en', timeout: 1000,
        spawn: (bin, args, options) => spawn(process.execPath, [slow, ...args], options),
      }),
      (err) => err.code === 'timeout',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
