'use strict';

// Hologram mode (capri.js, panel.js, speech.js): a recording of her says nothing, except a
// coding-assistant permission request, a chat or setup panel you opened yourself — and those still
// type and answer.
//   node --test tests/hologram.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// no animation while these pages are built: their lines are shown at once
globalThis.matchMedia ??= () => ({ matches: true, addEventListener() {} });
const load = (file) => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', file)).href);

// Just enough DOM for a real Panel: every element it looks for exists, and the chat form keeps its
// listeners so a submit can be played like a real one.
const fakeEl = () => {
  const listeners = {};
  return {
    listeners,
    hidden: false,
    textContent: '',
    value: '',
    dataset: {},
    style: { setProperty() {}, transform: '' },
    offsetWidth: 0,
    offsetHeight: 0,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    setAttribute() {},
    getAttribute() { return null; },
    removeAttribute() {},
    replaceChildren() {},
    focus() {},
  };
};

const fakePanel = () => {
  const parts = new Map();
  return {
    ...fakeEl(),
    querySelector(selector) {
      if (!parts.has(selector)) parts.set(selector, fakeEl());
      return parts.get(selector);
    },
  };
};

async function makePanel() {
  const previous = {
    document: globalThis.document,
    innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    Audio: globalThis.Audio,
  };
  globalThis.document = { getElementById: () => null, createElement: () => fakeEl() };
  globalThis.innerWidth = 1600;
  globalThis.innerHeight = 900;
  globalThis.requestAnimationFrame = (fn) => { fn(); return 0; };
  globalThis.Audio = class { pause() {} play() { return Promise.resolve(); } };
  const { Panel } = await load('panel.js');
  const panel = new Panel({ panel: fakePanel(), ticker: fakePanel(), labels: { state: {} } });
  const restore = () => {
    if (previous.document) globalThis.document = previous.document; else delete globalThis.document;
    globalThis.innerWidth = previous.innerWidth;
    globalThis.innerHeight = previous.innerHeight;
    if (previous.requestAnimationFrame) globalThis.requestAnimationFrame = previous.requestAnimationFrame; else delete globalThis.requestAnimationFrame;
    if (previous.Audio) globalThis.Audio = previous.Audio; else delete globalThis.Audio;
  };
  return { panel, restore };
}

test('in a hologram, only the chat she was opened for is read aloud', async () => {
  const { Speech } = await load('speech.js');
  const voice = { speaking: false, volume: 0.7 };
  const speech = new Speech({ voice, host: {} });
  speech.configure({ voiceMode: 'all', ttsEngine: 'system', lang: 'fr' });

  const read = [];
  speech.system = async (text) => { read.push(text); };
  speech.paused = true;

  await speech.say('une remarque de passage', { kind: 'line' });
  await speech.say('une réponse dans son chat', { kind: 'chat' });
  assert.deepEqual(read, ['une réponse dans son chat'], 'the chat answer is the only line read');
  assert.equal(voice.speaking, false, 'and she is quiet again after it');

  assert.equal(speech.wants('line'), false, 'her usual lines stay muted');
  assert.equal(speech.wants('chat'), true, 'the chat you opened is still read');

  speech.configure({ voiceMode: 'off' });
  assert.equal(speech.wants('chat'), false, 'with her voice off, even that stays silent');

  speech.configure({ voiceMode: 'all' });
  speech.paused = false;
  assert.equal(speech.wants('line'), true, 'normal lines come back when she is herself again');

  speech.configure({ voiceMode: 'all', muted: true });
  assert.equal(speech.wants('chat'), false, 'muting her still wins over an open chat');
});

test('a permission request really shows in the hologram', async () => {
  const { panel, restore } = await makePanel();
  try {
    panel.paused = true;
    const shown = panel.say({
      kind: 'alert',
      face: 'many',
      line: 'Claude veut modifier un fichier.',
      quote: 'main.js',
      hold: null,
    });
    assert.equal(shown, true, 'the prompt reaches the panel');
    assert.equal(panel.current.kind, 'alert');
    assert.equal(panel.current.quote, 'main.js');
    assert.equal(panel.el.hidden, false, 'her panel is on screen');
    assert.equal(panel.line.textContent, 'Claude veut modifier un fichier.', 'with its line written');
  } finally {
    restore();
  }
});

test('opening a chat during the hologram still shows it, types and sends', async () => {
  const { panel, restore } = await makePanel();
  try {
    panel.paused = true;

    assert.equal(panel.say({ kind: 'info', line: 'une remarque' }), false, 'a passing line stays quiet');
    assert.equal(panel.current, null, 'and nothing was put on screen');

    const sent = [];
    const shown = panel.say({
      kind: 'chat',
      badge: 'CHAT',
      line: '',
      hold: null,
      chat: { placeholder: 'Parle-moi', send: 'Envoyer', close: 'Fermer', noteTag: 'Note', note: 'Local' },
      onSend: (text) => sent.push(text),
    });
    assert.equal(shown, true, 'the chat you opened still appears');
    assert.ok(panel.current.chat, 'and is the message on screen');
    assert.equal(panel.chatInput.disabled, false, 'the line to type in is ready');
    assert.equal(panel.chatSend.disabled, false);

    panel.chatInput.value = '  salut  ';
    panel.chatForm.listeners.submit[0]({ preventDefault() {} });
    assert.deepEqual(sent, ['salut'], 'what you typed reaches her, trimmed');
    assert.equal(panel.chatInput.value, '', 'the field is cleared for the next line');

    panel.chatInput.disabled = true;
    panel.chatInput.value = 'pendant sa réponse';
    panel.chatForm.listeners.submit[0]({ preventDefault() {} });
    assert.deepEqual(sent, ['salut'], 'nothing is sent while she is answering');
  } finally {
    restore();
  }
});

test('a setup panel you launch in the hologram still shows and takes what you type', async () => {
  const { panel, restore } = await makePanel();
  try {
    panel.paused = true;
    assert.equal(panel.say({ kind: 'info', guide: true, line: 'Bienvenue à bord !' }), false, 'an automatic guide stays paused');

    const sent = [];
    const shown = panel.say({
      kind: 'info',
      face: 'aside',
      guide: true,
      config: true,
      hold: null,
      line: 'Colle ta clé ici.',
      chat: { placeholder: 'sk-…', send: 'Enregistrer', close: 'Plus tard', noteTag: 'Clé', note: 'Locale', secret: true },
      onSend: (text) => sent.push(text),
    });
    assert.equal(shown, true, 'the setup panel you opened still appears');
    assert.equal(panel.chatInput.type, 'password', 'a secret field stays secret');
    assert.equal(panel.chatInput.disabled, false);
    panel.chatInput.value = 'sk-test';
    panel.chatForm.listeners.submit[0]({ preventDefault() {} });
    assert.deepEqual(sent, ['sk-test'], 'what you typed reaches the setup');

    // a progress line of the same setup (kind 'work', still a guide panel) also gets through
    assert.equal(panel.say({ kind: 'work', guide: true, config: true, line: 'Téléchargement du modèle…', hold: null }), true);
    assert.equal(panel.current.line, 'Téléchargement du modèle…');
    assert.equal(panel.current.guide, true);
  } finally {
    restore();
  }
});
