'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createIncomingCall } = require('../src/main/incoming-call');
const { TRAY } = require('../src/main/labels');

function fixture() {
  const handlers = new Map();
  const listeners = new Map();
  const commands = [];
  const windows = [];
  const overlayWebContents = { id: 'overlay' };
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.bounds = { width: options.width, height: options.height };
      this.events = new Map();
      this.isDead = false;
      this.webContents = { sent: [], send: (...args) => this.webContents.sent.push(args) };
      windows.push(this);
    }
    once(name, fn) { this.events.set(name, fn); }
    on(name, fn) { this.events.set(name, fn); }
    loadURL(url) { this.url = url; }
    show() { this.shown = true; }
    focus() { this.focused = true; }
    getBounds() { return this.bounds; }
    setPosition(x, y) { this.position = { x, y }; }
    isDestroyed() { return this.isDead; }
    close() { this.isDead = true; this.events.get('closed')?.(); }
  }
  const ipcMain = {
    handle(name, fn) { handlers.set(name, fn); },
    on(name, fn) { listeners.set(name, fn); },
  };
  const call = createIncomingCall({ BrowserWindow: FakeWindow, ipcMain, preload: '/safe/preload.js', protocolUrl: 'capri://app/src/renderer/call.html', sendCommand: (...args) => commands.push(args), screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) }, getOverlayWebContents: () => overlayWebContents });
  return { call, handlers, listeners, commands, windows, overlayWebContents };
}

test('the menu label exists in French and sits in the Interaction section, under Talk to her', () => {
  assert.equal(TRAY.fr.incomingCall, 'Recevoir un appel de Capri');
  const main = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  const section = main.indexOf('const interactionItems = [');
  const talk = main.indexOf('{ label: t.talk,', section);
  const call = main.indexOf('{ label: t.incomingCall, click: () => incomingCall.show() },', section);
  assert.ok(section >= 0 && talk >= 0 && call > talk, 'the call entry sits under Talk to her, in the same section');
});

test('the incoming screen references both required assets and supports a ringtone activation fallback', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/call.html'), 'utf8');
  const ui = fs.readFileSync(path.join(__dirname, '../src/renderer/call-ui.js'), 'utf8');
  assert.ok(fs.existsSync(path.join(__dirname, '../assets/capri-calling-image.png')));
  assert.ok(fs.existsSync(path.join(__dirname, '../assets/songs/phone-call.mp3')));
  assert.match(html, /capri:\/\/app\/assets\/capri-calling-image\.png/);
  assert.match(html, /capri:\/\/app\/assets\/songs\/phone-call\.mp3/);
  assert.match(html, /loop preload="auto"/);
  assert.match(ui, /\$\('enable-sound'\)/);
  assert.match(ui, /ringtone\.pause\(\)/);
});

test('only one incoming call can exist, and accept then hang-up uses the explicit call lifecycle', async () => {
  const f = fixture();
  assert.equal(f.call.show(), true);
  assert.equal(f.call.show(), false);
  assert.equal(f.windows.length, 1);
  const event = { sender: f.windows[0].webContents };
  assert.equal(await f.handlers.get('call:accept')(event), true);
  assert.equal(f.call.accepted, true);
  assert.deepEqual(f.commands[0][0], 'callAccepted');
  f.listeners.get('call:state')(event, { state: 'listening', message: '' });
  assert.deepEqual(f.windows[0].webContents.sent.at(-1), ['call:uiState', { state: 'listening', message: '' }]);
  assert.equal(await f.handlers.get('call:end')(event), true);
  assert.equal(f.call.active, false);
  assert.deepEqual(f.commands[1][0], 'callEnded');
});

test('refusing or closing an unanswered call never accepts it or starts a conversation', async () => {
  const refused = fixture();
  refused.call.show();
  const event = { sender: refused.windows[0].webContents };
  assert.equal(await refused.handlers.get('call:refuse')(event), true);
  assert.equal(refused.call.accepted, false);
  assert.deepEqual(refused.commands.map(([name]) => name), ['callCancelled']);

  const closed = fixture();
  closed.call.show();
  closed.windows[0].close();
  assert.deepEqual(closed.commands.map(([name]) => name), ['callCancelled']);
});

test('call IPC rejects a different renderer and duplicate accept attempts', async () => {
  const f = fixture();
  f.call.show();
  const wrong = { sender: {} };
  assert.equal(await f.handlers.get('call:accept')(wrong), false);
  const event = { sender: f.windows[0].webContents };
  assert.equal(await f.handlers.get('call:accept')(event), true);
  assert.equal(await f.handlers.get('call:accept')(event), false);
  assert.equal(f.commands.filter(([name]) => name === 'callAccepted').length, 1);
});

test('accepted call mirrors verified transcript lines from the overlay only', async () => {
  const f = fixture();
  f.call.show();
  const callEvent = { sender: f.windows[0].webContents };
  f.listeners.get('call:transcript')({ sender: f.overlayWebContents }, { speaker: 'user', text: 'before accept' });
  assert.equal(f.windows[0].webContents.sent.length, 0);
  await f.handlers.get('call:accept')(callEvent);
  f.listeners.get('call:transcript')({ sender: {} }, { speaker: 'user', text: 'spoofed' });
  f.listeners.get('call:transcript')({ sender: f.overlayWebContents }, { speaker: 'user', text: 'real words', final: true });
  assert.deepEqual(f.windows[0].webContents.sent.at(-1), ['call:transcript', { speaker: 'user', text: 'real words', final: true }]);
});

test('call transcript UI uses asymmetrical speaker bubbles and never mirrors invented text', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/call.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/call.css'), 'utf8');
  const ui = fs.readFileSync(path.join(__dirname, '../src/renderer/call-ui.js'), 'utf8');
  assert.match(html, /id="transcript"/);
  assert.match(css, /\.message--capri \{ align-self: start;/);
  assert.match(css, /\.message--user \{ align-self: end;/);
  assert.match(ui, /onCallTranscript\(addTranscript\)/);
  assert.match(ui, /textContent = String\(line\)\.trim\(\)/);
  assert.match(ui, /classList\.toggle\('is-connected', state !== 'incoming'\)/);
  assert.match(css, /\.call-card\.is-connected \.portrait-wrap \{ display: none; \}/);
  assert.match(css, /background: transparent/);
  assert.match(css, /\.conversation \{ width: calc\(100% \+ 20px\)/);
  assert.match(css, /\.message \{ max-width: 94%/);
});

test('call window is transparent, centered before acceptance, then moves top-right', async () => {
  const f = fixture();
  f.call.show();
  assert.equal(f.windows[0].options.transparent, true);
  assert.equal(f.windows[0].options.backgroundColor, '#00000000');
  assert.equal(f.windows[0].position.x, 525);
  assert.equal(f.windows[0].position.y, 145);
  await f.handlers.get('call:accept')({ sender: f.windows[0].webContents });
  assert.equal(f.windows[0].position.x, 1030);
  assert.equal(f.windows[0].position.y, 20);
});
