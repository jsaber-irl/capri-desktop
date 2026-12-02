'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { normalizeVoicePatch, LIMITS } = require('../src/main/voice-settings');

const load = (file) => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', file)).href);

class Param {
  constructor(value = 0) { this.value = value; }
  setValueAtTime(value) { this.value = value; }
  exponentialRampToValueAtTime(value) { this.value = value; }
  linearRampToValueAtTime(value) { this.value = value; }
}

class Node {
  constructor() {
    this.gain = new Param(1);
    this.frequency = new Param(0);
    this.delayTime = new Param(0);
    this.playbackRate = new Param(1);
    this.detune = new Param(0);
    this.Q = new Param(1);
    this.fftSize = 512;
    this.listeners = {};
    this.connections = [];
  }
  connect(node) { this.connections.push(node); return node; }
  disconnect() {}
  start() {}
  stop() {}
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  emit(type) { for (const fn of this.listeners[type] || []) fn(); }
  getByteTimeDomainData() {}
}

class FakeContext {
  constructor() {
    this.currentTime = 10;
    this.state = 'running';
    this.destination = new Node();
    this.sources = [];
    this.oscillators = [];
    this.filters = [];
    this.delays = [];
    this.shapers = [];
  }
  createGain() { return new Node(); }
  createBufferSource() { const node = new Node(); this.sources.push(node); return node; }
  createOscillator() { const node = new Node(); node.type = 'sine'; this.oscillators.push(node); return node; }
  createBiquadFilter() { const node = new Node(); node.type = 'lowpass'; this.filters.push(node); return node; }
  createDelay() { const node = new Node(); this.delays.push(node); return node; }
  createWaveShaper() { const node = new Node(); this.shapers.push(node); return node; }
  createAnalyser() { return new Node(); }
}

test('voice settings are clamped and the no-processing switch bypasses every added effect', async () => {
  const { voiceSettings } = await load('speech.js');
  const defaults = voiceSettings({});
  assert.deepEqual(defaults, { active: true, pitch: 1, rate: 1, robot: 0, glitch: 0, layers: false });

  const loud = voiceSettings({ voicePitch: 3, ttsRate: 0.1, voiceRobot: 2, voiceGlitch: -1, voiceLayers: true });
  assert.deepEqual(loud, { active: true, pitch: 1.6, rate: 0.5, robot: 1, glitch: 0, layers: true });

  const untouched = voiceSettings({ voiceEffects: false, voicePitch: 1.4, ttsRate: 1.25, voiceRobot: 1, voiceGlitch: 1, voiceLayers: true });
  assert.deepEqual(untouched, { active: false, pitch: 1, rate: 1.25, robot: 0, glitch: 0, layers: false });
});

test('the hub patch only accepts known settings and clamps their ranges', () => {
  assert.deepEqual(normalizeVoicePatch({ voicePitch: 9, voiceRobot: -2, voiceGlitch: '0.5', ttsRate: 1.234, voiceLayers: true, voiceEffects: false }), {
    voicePitch: LIMITS.voicePitch.max,
    ttsRate: 1.25,
    voiceRobot: 0,
    voiceGlitch: 0.5,
    voiceLayers: true,
    voiceEffects: false,
  });
  assert.deepEqual(normalizeVoicePatch({ voicePitch: 'nope', extra: 1, voiceLayers: 'yes' }), {});
  assert.deepEqual(normalizeVoicePatch(null), {});
});

test('playback applies pitch, compensated speed, robot, glitch and two quieter layers', async () => {
  const { Speech, voiceSettings } = await load('speech.js');
  const speech = new Speech({ voice: { speaking: false, volume: 0.7, master: new Node() }, host: {} });
  speech.effects = voiceSettings({ voicePitch: 1.5, ttsRate: 1.2, voiceRobot: 0.6, voiceGlitch: 0.5, voiceLayers: true });
  speech.fx = false;
  const ctx = new FakeContext();
  const token = {};
  speech.current = token;
  const done = speech.play(ctx, {}, 'calm', token);

  const [main, higher, lower] = ctx.sources;
  assert.equal(ctx.sources.length, 3, 'the main source and its two layers');
  assert.ok(Math.abs(main.playbackRate.value - 0.8) < 1e-9, 'speed is compensated for the raised pitch');
  assert.ok(Math.abs(main.detune.value - 1200 * Math.log2(1.5)) < 1e-9);
  assert.equal(higher.detune.value, 600);
  assert.equal(lower.detune.value, -600);
  assert.deepEqual(ctx.oscillators.map((node) => node.frequency.value), [42, 19]);
  assert.ok(ctx.shapers.some((node) => node.curve?.length === 256), 'the glitch curve is installed');

  main.emit('ended');
  await done;
  assert.equal(speech.layers.length, 2);
});

test('the system voice receives pitch and speed, and no added effect', async () => {
  const { Speech, voiceSettings } = await load('speech.js');
  const speech = new Speech({ voice: { speaking: false, volume: 0.7, master: new Node() }, host: {} });
  speech.lang = 'en';
  speech.effects = voiceSettings({ voicePitch: 1.5, ttsRate: 1.2, voiceRobot: 1, voiceGlitch: 1, voiceLayers: true });
  const oldUtterance = globalThis.SpeechSynthesisUtterance;
  const oldSynthesis = globalThis.speechSynthesis;
  const oldTimeout = globalThis.setTimeout;
  let said = null;
  try {
    globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    globalThis.speechSynthesis = { getVoices: () => [], speak: (u) => { said = u; u.onend(); } };
    globalThis.setTimeout = (fn) => { fn(); return 0; };
    await speech.system('hello', 'calm', {});
  } finally {
    globalThis.SpeechSynthesisUtterance = oldUtterance;
    globalThis.speechSynthesis = oldSynthesis;
    globalThis.setTimeout = oldTimeout;
  }
  assert.equal(said.text, 'hello');
  assert.ok(Math.abs(said.pitch - 1.8) < 1e-9, 'mood pitch multiplied by the voice pitch');
  assert.ok(Math.abs(said.rate - 1.224) < 1e-9, 'mood pace multiplied by the speed');
});

test('no-processing really plays the voice as it came, without added nodes', async () => {
  const { Speech, voiceSettings } = await load('speech.js');
  const speech = new Speech({ voice: { speaking: false, volume: 0.7, master: new Node() }, host: {} });
  speech.effects = voiceSettings({ voiceEffects: false, voicePitch: 1.5, ttsRate: 1.25, voiceRobot: 1, voiceGlitch: 1, voiceLayers: true });
  speech.fx = false;
  const ctx = new FakeContext();
  const token = {};
  speech.current = token;
  const done = speech.play(ctx, {}, 'calm', token);
  const [main] = ctx.sources;
  assert.equal(ctx.sources.length, 1);
  assert.equal(main.playbackRate.value, 1.25);
  assert.equal(main.detune.value, 0);
  assert.equal(ctx.oscillators.length, 0);
  main.emit('ended');
  await done;
});
