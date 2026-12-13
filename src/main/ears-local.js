'use strict';

// Her ears, on this computer: the models of sherpa-onnx (Parakeet TDT and SenseVoice) turned into
// text by a local process. The audio never leaves the machine — there is no fetch and no address in
// this file — so the only thing that travels is the words she hears, once they are text.
//
// The models live in one folder under her user-data folder (ears-models): each sub-folder is one
// model, and a folder with tokens.txt and its .onnx files is a model she can use. A picker set to
// Auto chooses the installed model that covers the language you speak.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const MODELS_DIR = 'ears-models';

// The families she knows, in the order Auto should try them when two of them cover a language
// (the shortest list wins, see resolveModel).
const MODELS = Object.freeze([
  {
    id: 'parakeet-en',
    name: 'Parakeet TDT 0.6B (English)',
    kind: 'parakeet',
    langs: ['en'],
    note: 'English only, fastest',
  },
  {
    id: 'parakeet-multi',
    name: 'Parakeet TDT 0.6B v3 (25 European languages)',
    kind: 'parakeet',
    langs: ['en', 'fr', 'de', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'cs', 'sk', 'sv', 'no', 'da', 'fi', 'hu', 'ro', 'bg', 'hr', 'el', 'lt', 'lv', 'et', 'sl'],
    note: '25 European languages',
  },
  {
    id: 'sensevoice',
    name: 'SenseVoice (Chinese, Japanese, Korean, Cantonese, English)',
    kind: 'sensevoice',
    langs: ['zh', 'ja', 'ko', 'yue', 'en'],
    note: 'Asian languages and English',
  },
]);

const INSTALL_HINT = 'Get the models from https://github.com/k2-fsa/sherpa-onnx/releases (the sherpa-onnx-offline tool comes with `pip install sherpa-onnx`), unzip each model into her ears-models folder, then pick it in her menu › Senses.';

const withCode = (err, code) => Object.assign(err, { code });

// The folder her models live in (created by whoever first writes a model there, not by a read).
function modelsDir(userData) {
  return path.join(String(userData || ''), MODELS_DIR);
}

// A folder's files, sorted, or [] when it is not there (a missing model is not an error).
function listFiles(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

// The family a folder name belongs to: the model's own name first, then a name it starts, then any
// folder of that kind. Real sherpa folders are named after the toolkit
// (sherpa-onnx-nemo-parakeet-tdt-0.6b-v3), and such a folder gets every language its kind speaks.
function familyOf(id) {
  const key = String(id || '').toLowerCase();
  const exact = MODELS.find((model) => key === model.id);
  if (exact) return exact;
  const prefixed = MODELS.find((model) => key.startsWith(model.id));
  if (prefixed) return prefixed;
  const sameKind = MODELS.filter((model) => key.startsWith(model.kind) || key.includes(model.kind));
  if (!sameKind.length) return null;
  if (sameKind.length === 1) return sameKind[0];
  return { ...sameKind[0], langs: [...new Set(sameKind.flatMap((model) => model.langs))] };
}

function kindOf(id) {
  return familyOf(id)?.kind || '';
}

// The opposite of kindOf: the languages a folder name announces, unknown folders announcing none.
function langsOf(id) {
  return familyOf(id)?.langs || [];
}

// Every model she can use right now: one sub-folder with tokens.txt and at least one .onnx file.
// A broken folder is skipped without a word — the picker shows what really works.
function scanModels(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    const files = listFiles(full);
    if (!files.includes('tokens.txt')) continue;
    if (!files.some((name) => name.toLowerCase().endsWith('.onnx'))) continue;
    found.push({ id: entry.name, dir: full, files });
  }
  return found.sort((a, b) => a.id.localeCompare(b.id));
}

// How wide a model's language list is: Auto prefers the narrow one, so an English-only model is
// used for English and the 25-language one for everything else.
function span(entry) {
  const langs = langsOf(entry.id);
  return langs.length || Number.MAX_SAFE_INTEGER;
}

function covers(entry, lang) {
  return langsOf(entry.id).map((code) => code.toLowerCase()).includes(lang);
}

// Which installed model answers for a language. A model you picked by name wins while it is there;
// Auto (or a name that is gone) picks the installed model that covers the language. Never throws:
// `ok: false` with `code: 'nomodel'` (nothing installed) or `'nolanguage'` (installed, none covers
// the language you speak) is an answer too.
function resolveModel({ lang = 'en', model = 'auto', dir } = {}) {
  const want = String(lang || 'en').toLowerCase();
  const found = scanModels(dir);
  const picked = String(model || 'auto').toLowerCase();
  const named = picked && picked !== 'auto'
    ? found.find((entry) => entry.id.toLowerCase() === picked)
    : null;
  if (named) return { ok: true, id: named.id, dir: named.dir, kind: kindOf(named.id), auto: false };
  if (!found.length) return { ok: false, code: 'nomodel', lang: want };
  const fitting = found.filter((entry) => covers(entry, want));
  if (!fitting.length) return { ok: false, code: 'nolanguage', lang: want, installed: found.length };
  fitting.sort((a, b) => span(a) - span(b) || a.id.localeCompare(b.id));
  const best = fitting[0];
  return { ok: true, id: best.id, dir: best.dir, kind: kindOf(best.id), auto: true };
}

// The tool that runs the models: one of hers from the environment, else the name from pip. A name
// without a path is left to the spawn to find on the PATH (a light check keeps this cheap).
function binPath() {
  const custom = String(process.env.CAPRI_EARS_BIN || '').trim();
  if (custom) return { bin: custom, found: path.isAbsolute(custom) ? fs.existsSync(custom) : true };
  return { bin: 'sherpa-onnx-offline', found: true };
}

// One .onnx file by prefix: the exact "<prefix>.onnx" first, then "<prefix>…" (sherpa names its
// files encoder-epoch-99-avg-1.onnx, model.int8.onnx and so on).
function pickOnnx(dir, prefix) {
  const names = listFiles(dir).filter((name) => name.toLowerCase().endsWith('.onnx'));
  const exact = names.find((name) => name.toLowerCase() === `${prefix}.onnx`);
  return exact || names.find((name) => name.toLowerCase().startsWith(prefix)) || null;
}

// The flags for one model, or null when a file it needs is missing (the caller says so instead of
// starting a process that would fail without a word).
function cliArgs({ dir, kind, wav, threads = 2 } = {}) {
  if (!dir || !wav) return null;
  const tokens = path.join(dir, 'tokens.txt');
  if (!fs.existsSync(tokens)) return null;
  const n = Math.max(1, Math.min(8, Number(threads) || 2));
  if (kind === 'sensevoice') {
    const model = pickOnnx(dir, 'model');
    if (!model) return null;
    return [
      `--sensevoice-model=${path.join(dir, model)}`,
      `--tokens=${tokens}`,
      `--num-threads=${n}`,
      String(wav),
    ];
  }
  const encoder = pickOnnx(dir, 'encoder');
  const decoder = pickOnnx(dir, 'decoder');
  const joiner = pickOnnx(dir, 'joiner');
  if (!encoder || !decoder || !joiner) return null;
  return [
    `--tokens=${tokens}`,
    `--encoder=${path.join(dir, encoder)}`,
    `--decoder=${path.join(dir, decoder)}`,
    `--joiner=${path.join(dir, joiner)}`,
    `--num-threads=${n}`,
    String(wav),
  ];
}

// What the tool says on its last result line: {"text": "hello world"}. Some builds prefix each
// word with ▁ (the sentencepiece marker), which is a space for us.
function parseOutput(stdout) {
  const line = String(stdout || '')
    .split(/\r?\n/)
    .filter((row) => /"text"\s*:/.test(row))
    .pop() || '';
  if (!line) return '';
  const match = line.match(/"text"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (!match) return '';
  let text = match[1];
  try {
    text = JSON.parse(`"${match[1]}"`);
  } catch {
    // (an escape the tool wrote by hand: the raw value is still readable)
  }
  return String(text).replace(/▁/g, ' ').replace(/\s+/g, ' ').trim();
}

// One recording turned into words, on this computer. `spawn` can be replaced (the test runs a tiny
// script instead of the tool): the real path is always a local process, never a request.
function transcribe({ dir, wav, lang, model = 'auto', threads, timeout = 60000, spawn: spawner = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const found = resolveModel({ lang, model, dir });
    if (!found.ok) {
      reject(withCode(new Error(found.code === 'nomodel' ? 'no local model is installed' : 'no installed model covers that language'), found.code));
      return;
    }
    if (!wav || !fs.existsSync(wav)) {
      reject(withCode(new Error('no audio file to read'), 'noaudio'));
      return;
    }
    const args = cliArgs({ dir: found.dir, kind: found.kind, wav, threads });
    if (!args) {
      reject(withCode(new Error(`the files of ${found.id} are incomplete (tokens.txt and its .onnx files are needed)`), 'noargs'));
      return;
    }
    const { bin, found: here } = binPath();
    if (!here) {
      reject(withCode(new Error(`sherpa-onnx-offline is not at ${bin}`), 'nobin'));
      return;
    }
    let child;
    try {
      child = spawner(bin, args, { windowsHide: true });
    } catch (err) {
      reject(withCode(err, 'failed'));
      return;
    }
    let out = '';
    let errs = '';
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // (already gone)
      }
      finish(reject, withCode(new Error(`the local model took longer than ${Math.round(timeout / 1000)} s`), 'timeout'));
    }, Math.max(1000, Number(timeout) || 60000));
    child.stdout?.on('data', (chunk) => { out += chunk; });
    child.stderr?.on('data', (chunk) => { errs += chunk; });
    child.on('error', (err) => finish(reject, withCode(err, err?.code === 'ENOENT' ? 'nobin' : 'failed')));
    child.on('close', (code) => {
      if (code === 0) {
        finish(resolve, parseOutput(out));
        return;
      }
      const why = String(errs || out).replace(/\s+/g, ' ').trim().slice(0, 200);
      finish(reject, withCode(new Error(why || `sherpa-onnx-offline exited with ${code}`), 'failed'));
    });
  });
}

module.exports = {
  MODELS_DIR,
  MODELS,
  INSTALL_HINT,
  modelsDir,
  familyOf,
  kindOf,
  langsOf,
  scanModels,
  resolveModel,
  binPath,
  cliArgs,
  parseOutput,
  transcribe,
};
