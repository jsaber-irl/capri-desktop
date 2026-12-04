// Her voice: her chat answers (or everything she says) read out loud, the way she feels.
//
// Two ways. The system's own voices (free, offline: Windows' voices, Irina / Svetlana in Russian), pitched
// and paced by her mood. Or a speech engine (main.js tts.js: Chatterbox on this PC, started by her; OpenAI,
// ElevenLabs, or an OpenAI-compatible server), told her mood. A service's voice is played through her "many
// minds" effect: a chorus of slightly delayed copies of her, like the dozens of minds she's made of, and a
// little digital edge. Her body nods along while she talks.

const LOCALES = { ru: 'ru-RU', en: 'en-US', fr: 'fr-FR' };
// female system voices she'd rather use, by language (Windows, macOS, Edge's names)
const PREFERRED = {
  ru: ['svetlana', 'dariya', 'irina', 'ekaterina', 'milena', 'anna', 'elena', 'alena'],
  en: ['aria', 'jenny', 'ava', 'emma', 'zira', 'samantha', 'susan', 'hazel', 'libby', 'sonia', 'michelle'],
};
const MALE = /pavel|dmitry|david|mark|guy|george|james|paul|daniel|thomas|ryan|eric|roger|christopher/i;
// pitch and pace by mood (the system voice): higher and quicker when she's up, lower when she's down
const PROSODY = {
  calm: [1.2, 1.02], happy: [1.32, 1.08], laugh: [1.38, 1.1], angry: [0.95, 1.14], annoyed: [1.05, 1.06],
  sad: [1.0, 0.88], shy: [1.4, 0.96], smug: [1.15, 0.98], surprised: [1.35, 1.12], dreamy: [1.15, 0.9], bored: [1.0, 0.9],
};

// Piper has no dials for feeling (Chatterbox and the services are told her mood as a style), so her mood moves its pace
// a little instead: quicker when she is up, slower and lower when she is down. Small, so it never sounds like a tape.
const PIPER_PACE = {
  calm: 1, happy: 1.05, laugh: 1.07, angry: 0.97, annoyed: 1, sad: 0.93, shy: 1.03, smug: 0.97, surprised: 1.06, dreamy: 0.94, bored: 0.92,
};

// How fast to play the audio of this engine in this mood, on top of the speed she is set to
export const paceFor = (engine, mood) => (engine === 'piper' ? PIPER_PACE[mood] || 1 : 1);

// Timbre settings, clamped once so a hand-edited config can never produce a
// silent or absurd voice. `voiceEffects: false` bypasses every added effect;
// the reading speed stays the user's own `ttsRate`.
const clamp = (value, min, max, fallback) => (Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback);
export function voiceSettings(cfg = {}) {
  const active = cfg.voiceEffects !== false;
  return {
    active,
    pitch: active ? clamp(cfg.voicePitch, 0.6, 1.6, 1) : 1,
    rate: clamp(cfg.ttsRate, 0.5, 2, 1),
    robot: active ? clamp(cfg.voiceRobot, 0, 1, 0) : 0,
    glitch: active ? clamp(cfg.voiceGlitch, 0, 1, 0) : 0,
    layers: active && cfg.voiceLayers === true,
  };
}

// How long the speech engine has to start making the audio. Past it she says so and speaks with the
// system's voice instead of leaving a silence the user cannot tell from a stuck application.
export const TTS_START_TIMEOUT_MS = 15000;
// A fallback is offered out loud at most this often: a broken key would otherwise interrupt every line.
const FALLBACK_NOTICE_MS = 10 * 60 * 1000;
// What she says when an engine fails and another voice can speak instead. The engine id is shown as
// the name the user picked, never as a path or an address.
const FALLBACK_NAME = { piper: 'Piper', chatterbox: 'Chatterbox', system: 'System', openai: 'OpenAI', elevenlabs: 'ElevenLabs', fish: 'Fish Audio', custom: 'Custom' };
const FALLBACK_LINES = {
  fr: (name) => `Ma voix ${name} ne répond pas. Je continue avec ma voix de secours.`,
  en: (name) => `My ${name} voice is not answering. I’ll go on with my fallback voice.`,
  ru: (name) => `Мой голос «${name}» не отвечает. Продолжу голосом из резерва.`,
};

// A promise that gives up after `ms`, answering the shape the speech service would have answered.
function withTimeout(promise, ms) {
  let timer = null;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, error: 'the voice did not start in time', code: 'timeout' }), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// What gets read out: no tags, no emoji, no links, no markdown, not too long.
export function speakable(text, max = 600) {
  let out = String(text || '')
    .replace(/\[\[[^\]]*\]\]/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/[*_`#>~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (out.length > max) {
    const cut = out.slice(0, max);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    out = end > max * 0.5 ? cut.slice(0, end + 1) : `${cut}…`;
  }
  return out;
}

export class Speech {
  constructor({ voice, host }) {
    this.voice = voice; // voice.js: her AudioContext and master volume, and her blips (hushed while she speaks)
    this.host = host;
    this.mode = 'off';  // 'off', 'chat' (her chat answers) or 'all' (everything she says)
    this.paused = false; // her menu's "Hologramme": a recording of her does not speak (capri.js, app.js)
    this.callMode = false; // an accepted voice call reads each chat answer, regardless of the usual voice mode
    this.engine = 'system';
    this.fx = true;     // her many-minds effect on a speech service's audio
    this.effects = voiceSettings({}); // pitch, speed, robot, glitch, layers
    this.layers = [];   // the two quiet copies, if enabled
    this.lang = 'en';
    this.current = null;
    this.source = null;
    this.onTalk = null;  // () => void, a beat of her talking (her body nods)
    this.onStart = null; // () => void, she starts talking (ears.js: stop listening to her own voice)
    this.onDone = null;  // () => void, she stopped talking (ears.js: it can listen again)
    this.onError = null; // (message, code) => void, the speech service failed (she falls back to the system voice)
    // she was cut off in the middle of a line, by the user talking over her (ears.js barge-in): the
    // caller drops the rest of that reply instead of hearing it later, out of order
    this.onInterrupted = null; // (reason) => void
    // a repairable failure happened and another engine could speak: ({ engine, code }) => void
    this.onOffer = null;
    this.offeredAt = 0; // when a fallback was last said out loud
    this.startTimeout = TTS_START_TIMEOUT_MS; // how long the engine has to start (a test sets it shorter)
    this.systemVoices = [];
    if (typeof speechSynthesis !== 'undefined') {
      const load = () => { this.systemVoices = speechSynthesis.getVoices(); };
      load();
      speechSynthesis.addEventListener?.('voiceschanged', load);
    }
  }

  configure(cfg) {
    this.mode = cfg.voiceMode || 'off';
    this.engine = cfg.ttsEngine || 'system';
    this.fx = cfg.ttsFx !== false;
    this.muted = Boolean(cfg.muted);
    this.lang = cfg.lang || 'en';
    this.effects = voiceSettings(cfg);
    this.rate = this.effects.rate;
    if (this.mode === 'off' || this.muted) this.stop();
  }

  // Whether she reads this kind of line: 'chat' (her answers), anything else ('line').
  wants(kind) {
    if (this.muted || this.mode === 'off') return false;
    if (this.paused && kind !== 'chat') return false; // a recording only reads the chat you opened
    return this.mode === 'all' || kind === 'chat';
  }

  get speaking() {
    return Boolean(this.current);
  }

  // Says it. Resolves once she's done (or cut off by the next thing she says, or stop()).
  async say(text, { mood = 'calm', kind = 'chat', force = false } = {}) {
    if (this.muted || (this.paused && kind !== 'chat') || (!force && !this.callMode && !this.wants(kind))) return; // call mode still respects the user's mute setting
    const words = speakable(text);
    if (!words) return;
    this.stop();
    const token = {};
    this.current = token;
    this.voice.speaking = true;
    this.onStart?.();
    try {
      if (this.engine !== 'system') {
        const ok = await this.cloud(words, mood, token);
        if (ok) return;
      }
      if (this.current === token) await this.system(words, mood, token);
    } finally {
      if (this.current === token) {
        this.current = null;
        this.voice.speaking = false;
        this.onDone?.();
      }
    }
  }

  // `reason` is only passed when someone else cuts her off (a barge-in): it drops the rest of that
  // reply and tells the caller, where a plain stop (another line, muting her) simply ends it.
  stop(reason = '') {
    const was = this.current;
    this.current = null;
    this.voice.speaking = false;
    try {
      this.source?.stop();
    } catch {
      // already over
    }
    for (const layer of this.layers) {
      try { layer.stop(); } catch {}
    }
    this.layers = [];
    this.source = null;
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    if (was) {
      this.onDone?.();
      if (reason) this.onInterrupted?.(reason);
    }
  }

  // A failure the user can repair (a key, an engine that stopped) is offered a voice instead of only
  // reported: the panel line says what happened (onError), and this says out loud which voice takes
  // over — once in a while, so a broken key does not interrupt every answer.
  offerFallback(code, fallback) {
    const engine = String(fallback?.engine || '');
    if (!engine || engine === this.engine) return;
    this.onOffer?.({ engine, code });
    const now = Date.now();
    if (now - this.offeredAt < FALLBACK_NOTICE_MS) return;
    if (!this.callMode && !this.wants('chat')) return;
    this.offeredAt = now;
    this.notice(engine);
  }

  // Said with the system's own voice, outside the usual flow: it is the one voice that still works
  // when the picked engine does not.
  notice(engine) {
    if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
    const name = FALLBACK_NAME[engine] || engine;
    const build = FALLBACK_LINES[this.lang] || FALLBACK_LINES.en;
    try {
      const u = new SpeechSynthesisUtterance(build(name));
      u.lang = LOCALES[this.lang] || 'en-US';
      const voice = this.pickVoice();
      if (voice) u.voice = voice;
      u.volume = Math.min(1, (this.voice.volume ?? 0.7) * 1.3);
      speechSynthesis.speak(u);
    } catch {
      // (a system without synthesis: the panel line was the message)
    }
  }

  // ---------- the system's voice ----------

  pickVoice() {
    const locale = LOCALES[this.lang] || 'en-US';
    const base = locale.slice(0, 2);
    const voices = this.systemVoices.filter((v) => v.lang?.toLowerCase().startsWith(base));
    if (!voices.length) return null;
    const names = PREFERRED[base] || [];
    const score = (v) => {
      const n = v.name.toLowerCase();
      const rank = names.findIndex((p) => n.includes(p));
      return (rank >= 0 ? 100 - rank : 0) + (/natural|online|neural/.test(n) ? 50 : 0) - (MALE.test(n) ? 80 : 0);
    };
    return [...voices].sort((a, b) => score(b) - score(a))[0];
  }

  system(text, mood, token) {
    if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return Promise.resolve();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = LOCALES[this.lang] || 'en-US';
      const v = this.pickVoice();
      if (v) u.voice = v;
      const [moodPitch, moodRate] = PROSODY[mood] || PROSODY.calm;
      u.pitch = Math.min(2, moodPitch * this.effects.pitch);
      u.rate = Math.min(2, moodRate * this.effects.rate);
      u.volume = Math.min(1, (this.voice.volume ?? 0.7) * 1.3);
      u.onboundary = () => this.current === token && this.onTalk?.();
      u.onend = () => resolve();
      u.onerror = () => resolve();
      speechSynthesis.speak(u);
      // some systems never say they're done: she doesn't wait forever
      setTimeout(resolve, 2000 + text.length * 120);
    });
  }

  // ---------- a speech service ----------

  // True once played (or cut off), false if the service couldn't (she says it with the system voice then).
  async cloud(text, mood, token) {
    const asked = this.host.ttsSpeak({ text, mood, lang: this.lang }).catch((err) => ({ ok: false, error: err.message, code: 'network' }));
    // an engine that never answers is a failure too, and it is named: waiting for it would leave her silent
    const res = await withTimeout(asked, this.startTimeout);
    if (this.current !== token) return true;
    if (!res?.ok) {
      this.onError?.(res?.error || 'failed', res?.code || 'unknown');
      this.offerFallback(res?.code || 'unknown', res?.fallback);
      return false;
    }
    const ctx = this.voice.wakeUp();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    let buffer;
    try {
      const bytes = res.audio instanceof ArrayBuffer ? res.audio : res.audio.buffer.slice(res.audio.byteOffset, res.audio.byteOffset + res.audio.byteLength);
      buffer = await ctx.decodeAudioData(bytes);
    } catch (err) {
      this.onError?.(err.message);
      return false;
    }
    if (this.current !== token) return true;
    await this.play(ctx, buffer, mood, token, { rate: this.rate * paceFor(this.engine, mood) });
    return true;
  }

  // Through her effect: a gentle high-pass and presence, a chorus of two copies of her a few
  // milliseconds behind, wavering (the other minds), and a little drive when she's angry.
  play(ctx, buffer, mood, token, { rate = this.effects.rate } = {}) {
    return new Promise((resolve) => {
      const src = ctx.createBufferSource();
      const effects = this.effects;
      src.buffer = buffer;
      // detune raises the pitch, the playback rate compensates its tempo so the
      // speed slider stays independent from the pitch one
      src.playbackRate.value = rate / effects.pitch;
      src.detune.value = 1200 * Math.log2(effects.pitch);
      this.source = src;
      const out = ctx.createGain();
      out.gain.value = 1.4;
      out.connect(this.voice.master);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      out.connect(analyser);
      let chain = src;
      if (effects.robot > 0) chain = this.robotStage(ctx, chain, effects.robot, src);
      if (effects.glitch > 0) chain = this.glitchStage(ctx, chain, effects.glitch, src);
      if (!this.fx) {
        chain.connect(out);
      } else {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 110;
        const presence = ctx.createBiquadFilter();
        presence.type = 'peaking';
        presence.frequency.value = 3200;
        presence.gain.value = 3;
        chain = chain.connect(hp).connect(presence);
        if (mood === 'angry') {
          const drive = ctx.createWaveShaper();
          const curve = new Float32Array(512);
          for (let i = 0; i < curve.length; i++) {
            const x = (i / (curve.length - 1)) * 2 - 1;
            curve[i] = Math.tanh(x * 2.2) / Math.tanh(2.2);
          }
          drive.curve = curve;
          chain = chain.connect(drive);
        }
        chain.connect(out);
        // the other minds: two delayed copies, their delay wavering slowly, a little thinner
        for (const [delayMs, depth, rate, level] of [[13, 4, 0.23, 0.32], [22, 6, 0.31, 0.2]]) {
          const d = ctx.createDelay(0.1);
          d.delayTime.value = delayMs / 1000;
          const lfo = ctx.createOscillator();
          lfo.frequency.value = rate;
          const lfoGain = ctx.createGain();
          lfoGain.gain.value = depth / 1000;
          lfo.connect(lfoGain).connect(d.delayTime);
          const thin = ctx.createBiquadFilter();
          thin.type = 'highpass';
          thin.frequency.value = 400;
          const g = ctx.createGain();
          g.gain.value = level;
          chain.connect(d).connect(thin).connect(g).connect(out);
          lfo.start();
          src.addEventListener('ended', () => lfo.stop());
        }
      }
      // her body nods with the loud bits
      const data = new Uint8Array(analyser.fftSize);
      const beat = setInterval(() => {
        if (this.current !== token) return;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        if (Math.sqrt(sum / data.length) > 0.08) this.onTalk?.();
      }, 220);
      src.addEventListener('ended', () => {
        clearInterval(beat);
        if (this.source === src) this.source = null;
        resolve();
      });
      const startAt = ctx.currentTime + 0.02;
      if (effects.layers) this.addLayers(ctx, buffer, src.playbackRate.value, startAt, out);
      src.start(startAt);
    });
  }

  // Ring modulation: a dry voice mixed with a voice multiplied by a 42 Hz
  // carrier. `amount` is the wet share.
  robotStage(ctx, input, amount, src) {
    const output = ctx.createGain();
    const dry = ctx.createGain();
    dry.gain.value = 1 - amount * 0.7;
    const wet = ctx.createGain();
    wet.gain.value = amount * 0.7;
    const ring = ctx.createGain();
    ring.gain.value = 0.35;
    const carrier = ctx.createOscillator();
    carrier.type = 'sine';
    carrier.frequency.value = 42;
    const depth = ctx.createGain();
    depth.gain.value = 0.65;
    carrier.connect(depth).connect(ring.gain);
    input.connect(dry).connect(output);
    input.connect(ring).connect(wet).connect(output);
    carrier.start();
    src.addEventListener('ended', () => { try { carrier.stop(); } catch {} });
    return output;
  }

  // Bit-crush through a quantising curve, with a square tremolo: a broken,
  // digital edge that follows the glitch slider.
  glitchStage(ctx, input, amount, src) {
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    const levels = Math.max(3, Math.round(24 - amount * 20));
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.round(x * levels) / levels;
    }
    shaper.curve = curve;
    const tremolo = ctx.createGain();
    tremolo.gain.value = 1 - amount * 0.25;
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 10 + amount * 18;
    const depth = ctx.createGain();
    depth.gain.value = amount * 0.35;
    lfo.connect(depth).connect(tremolo.gain);
    input.connect(shaper).connect(tremolo);
    lfo.start();
    src.addEventListener('ended', () => { try { lfo.stop(); } catch {} });
    return tremolo;
  }

  // Two quiet copies after the effects chain, one higher and one lower.
  addLayers(ctx, buffer, rate, startAt, out) {
    for (const [detune, delay, level] of [[600, 0.012, 0.16], [-600, 0.02, 0.13]]) {
      const layer = ctx.createBufferSource();
      layer.buffer = buffer;
      layer.playbackRate.value = rate;
      layer.detune.value = detune;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 7000;
      const gain = ctx.createGain();
      gain.gain.value = level;
      layer.connect(filter).connect(gain).connect(out);
      layer.start(startAt + delay);
      this.layers.push(layer);
    }
  }
}
