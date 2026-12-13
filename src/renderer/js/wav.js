// A recording as a WAV file. Her own ears (ears-local.js, sherpa-onnx) read WAV and nothing else,
// so the microphone is kept as numbers while she records and written once you stop. 16-bit mono
// PCM at 16 kHz is what the models were trained on; the browser's own rate is brought down here.
//
// Plain functions of numbers: no DOM, no audio device (tests/ears-wav.test.js).

const HEADER = 44;
const TARGET_RATE = 16000;

// The browser's rate down to the model's: each output sample is the average of the input samples
// it covers, which is the cheap version of a low-pass filter and enough for speech.
export function downsample(input, from, to = TARGET_RATE) {
  const source = from > 0 ? from : to;
  if (!input || !input.length || source === to) return input || new Float32Array(0);
  const ratio = source / to;
  const out = new Float32Array(Math.max(1, Math.floor(input.length / ratio)));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let n = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      n++;
    }
    out[i] = n ? sum / n : 0;
  }
  return out;
}

// Mono float samples (in -1..1) as a complete 16-bit PCM WAV file.
export function encodeWav(samples, sampleRate = TARGET_RATE) {
  const data = samples instanceof Float32Array ? samples : Float32Array.from(samples || []);
  const rate = Math.max(8000, Math.round(Number(sampleRate) || TARGET_RATE));
  const bytes = data.length * 2;
  const buffer = new ArrayBuffer(HEADER + bytes);
  const view = new DataView(buffer);
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);        // the fmt chunk's size
  view.setUint16(20, 1, true);         // PCM
  view.setUint16(22, 1, true);         // one channel
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);  // bytes a second
  view.setUint16(32, 2, true);         // bytes a frame
  view.setUint16(34, 16, true);        // bits a sample
  ascii(36, 'data');
  view.setUint32(40, bytes, true);
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, Number.isFinite(data[i]) ? data[i] : 0));
    view.setInt16(HEADER + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

// Several pieces of one recording as one WAV at 16 kHz (the microphone hands over one piece at a time).
export function pcmToWav(chunks, from) {
  const parts = (chunks || []).filter((chunk) => chunk && chunk.length);
  const total = parts.reduce((n, chunk) => n + chunk.length, 0);
  const merged = new Float32Array(total);
  let at = 0;
  for (const chunk of parts) {
    merged.set(chunk, at);
    at += chunk.length;
  }
  return encodeWav(downsample(merged, from, TARGET_RATE), TARGET_RATE);
}
