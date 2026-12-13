'use strict';

// Her own ears read a WAV and nothing else: the recording is written by wav.js, so its header, its
// rate and its clamping are checked here rather than in a live recording.
//   npm run test:ears-wav

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = (file) => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', file)).href);

test('a WAV header says what the model expects: PCM, one channel, 16 bits, 16 kHz', async () => {
  const { encodeWav } = await load('wav.js');
  const samples = new Float32Array(1600); // a tenth of a second
  const buffer = encodeWav(samples, 16000);
  const view = new DataView(buffer);
  const text = (offset, length) => String.fromCharCode(...new Uint8Array(buffer, offset, length));
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(text(8, 4), 'WAVE');
  assert.equal(text(12, 4), 'fmt ');
  assert.equal(view.getUint16(20, true), 1, 'PCM');
  assert.equal(view.getUint16(22, true), 1, 'mono');
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(text(36, 4), 'data');
  assert.equal(view.getUint32(40, true), samples.length * 2);
  assert.equal(buffer.byteLength, 44 + samples.length * 2);
  assert.equal(view.getUint32(4, true), buffer.byteLength - 8);
});

test('a sample is clamped into a 16-bit value, never wrapped around', async () => {
  const { encodeWav } = await load('wav.js');
  const buffer = encodeWav(new Float32Array([2, -2, 0, 0.5]), 16000);
  const view = new DataView(buffer);
  assert.equal(view.getInt16(44, true), 32767);
  assert.equal(view.getInt16(46, true), -32768);
  assert.equal(view.getInt16(48, true), 0);
  assert.ok(view.getInt16(50, true) > 16000);
});

test('the browser rate is brought down to 16 kHz, in averages of what it covers', async () => {
  const { downsample } = await load('wav.js');
  const input = new Float32Array(48000).fill(0.5);
  const out = downsample(input, 48000, 16000);
  assert.equal(out.length, 16000);
  assert.ok(Math.abs(out[0] - 0.5) < 1e-6, 'a flat signal stays flat');
  assert.equal(downsample(input, 16000, 16000), input, 'no change when the rate is already right');
  assert.equal(downsample(new Float32Array(0), 48000, 16000).length, 0);
});

test('one recording made of several pieces becomes one WAV at 16 kHz', async () => {
  const { pcmToWav } = await load('wav.js');
  const chunks = [new Float32Array(24000).fill(0.1), new Float32Array(24000).fill(0.1)];
  const buffer = pcmToWav(chunks, 48000);
  const view = new DataView(buffer);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint32(40, true), 16000 * 2, 'a second of sound');
  assert.equal(pcmToWav([], 48000).byteLength, 44, 'nothing said: an empty but valid file');
});
