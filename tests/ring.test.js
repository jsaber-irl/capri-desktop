'use strict';

// Her circular menu (ring.js) and what's behind its tabs: where the ring and its card go on a
// screen, the shape of a sector, how the mic's sensitivity and level are read (ears.js), where you
// stand in the bond (bond.js progressOf) and editing her notebook by hand.
//   npm run test:ring

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const load = (file) => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', file)).href);

test('the ring and its card are put where there is room, on either side of her', async () => {
  const { place } = await load('ring.js');
  // in the middle of a wide screen: ring on her, card on the right
  let at = place({ cx: 800, cy: 600, size: 480, vw: 1600, vh: 900 });
  assert.equal(at.side, 'right');
  assert.equal(at.left, 560);
  assert.equal(at.cardLeft, 560 + 480 + 18);
  assert.ok(at.top >= 8 && at.top + at.size <= 900 - 8);
  // at the right edge: the card goes to her left
  at = place({ cx: 1500, cy: 500, size: 480, vw: 1600, vh: 900 });
  assert.equal(at.side, 'left');
  assert.ok(at.cardLeft >= 8 && at.cardLeft + 372 <= at.left);
  assert.ok(at.left + at.size <= 1600 - 8);
  // at the left edge of a narrow screen: the ring slides over so the card fits
  at = place({ cx: 120, cy: 500, size: 480, vw: 1100, vh: 800 });
  assert.equal(at.side, 'right');
  assert.ok(at.cardLeft + 372 <= 1100 - 8, JSON.stringify(at));
  assert.ok(at.left >= 8);
  // a small screen: the ring shrinks to fit
  at = place({ cx: 500, cy: 400, size: 520, vw: 1000, vh: 500 });
  assert.equal(at.size, 484);
  assert.ok(at.top >= 8 && at.top + at.size <= 500);
});

test('the Mods card can grow to 500 pixels and still fit on the available screen side', async () => {
  const { place } = await load('ring.js');
  const at = place({ cx: 800, cy: 500, size: 460, vw: 1440, vh: 900, cardW: 500 });
  // A 500 px card plus ring and gap cannot fit to the right of this centred ring.
  assert.equal(at.side, 'left');
  assert.ok(at.cardLeft >= 8);
  assert.ok(at.cardLeft + 500 <= at.left - 18);
  const edge = place({ cx: 1360, cy: 500, size: 460, vw: 1440, vh: 900, cardW: 500 });
  assert.equal(edge.side, 'left');
  assert.ok(edge.cardLeft >= 8);
  assert.ok(edge.cardLeft + 500 <= edge.left - 18);
});

test('ten sectors are drawn as closed annular shapes with a gap between them', async () => {
  const { sectorPath, sectorMid, polar } = await load('ring.js');
  const { ORDER } = await load('ring-tabs.js');
  assert.equal(ORDER.length, 10);
  assert.equal(ORDER[0], 'bond');
  assert.equal(ORDER[1], 'brain');
  assert.ok(ORDER.includes('mods'));
  const d = sectorPath(0);
  assert.match(d, /^M [\d. ]+ A 222 222 0 0 1 [\d. ]+ L [\d. ]+ L [\d. ]+ A 142 142 0 0 0 [\d. ]+ L [\d. ]+ Z$/);
  assert.notEqual(sectorPath(0), sectorPath(1));
  // the first sector's middle is straight up from the centre, the third's off to the right
  const top = sectorMid(0);
  assert.ok(Math.abs(top.x - 230) < 0.01 && top.y < 230);
  const right = sectorMid(2);
  assert.ok(right.x > 230 && right.y < 240);
  const [x, y] = polar(100, 0);
  assert.equal(Math.round(x), 330);
  assert.equal(Math.round(y), 230);
});

test('the mic: sensitivity sets the voice threshold, and the meter reads a normal voice about half way', async () => {
  const { micThreshold, meterLevel } = await load('ears.js');
  assert.ok(Math.abs(micThreshold(0.4) - 0.012) < 0.0015, 'the default is the old fixed level');
  assert.ok(micThreshold(0) > micThreshold(0.5) && micThreshold(0.5) > micThreshold(1));
  assert.equal(micThreshold(5), micThreshold(1));
  assert.equal(micThreshold(NaN), micThreshold(0.4));
  assert.equal(meterLevel(0), 0);
  assert.equal(meterLevel(1), 1);
  assert.ok(meterLevel(0.03) > 0.4 && meterLevel(0.03) < 0.6);
});

test('the mic: a level meter can be asked for, opens the mic for itself, and closes it again', async () => {
  const { Ears } = await load('ears.js');
  const states = [];
  let opened = 0;
  let stopped = 0;
  globalThis.navigator ??= {};
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async (c) => { opened += 1; return { getTracks: () => [{ stop: () => { stopped += 1; } }], c }; },
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: 'default', label: 'Default - X' },
          { kind: 'audioinput', deviceId: 'a1', label: 'Headset' },
          { kind: 'audiooutput', deviceId: 'o1', label: 'Speakers' },
          { kind: 'audioinput', deviceId: 'communications', label: 'Comms' },
        ],
      },
    },
  });
  globalThis.AudioContext = class {
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { fftSize: 0, getByteTimeDomainData() {} }; }
    close() { return Promise.resolve(); }
  };
  try {
    const ears = new Ears({ host: {}, capri: {}, panel: { say() {} }, voice: {}, brain: { lang: 'ru' }, speech: {} });
    ears.onState = (s) => states.push(s);
    assert.equal(await ears.watch(true), false, 'off: nothing opens');
    await ears.watch(false); // (every ask is paired with a let-go)
    ears.configure({ ears: true, micSensitivity: 1 });
    assert.equal(ears.voiceLevel, 0.035 * 0.08);
    assert.equal(await ears.watch(true), true);
    assert.equal(ears.state, 'metering');
    assert.equal(opened, 1);
    await ears.watch(true); // a second one watching: the same mic
    assert.equal(opened, 1);
    await ears.watch(false);
    assert.equal(ears.state, 'metering', 'still one watching');
    await ears.watch(false);
    assert.equal(ears.state, 'off');
    assert.equal(stopped, 1);
    assert.deepEqual(await ears.devices(), [{ id: '', label: '' }, { id: 'a1', label: 'Headset' }]);
  } finally {
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete globalThis.navigator;
    delete globalThis.AudioContext;
  }
});

test('an accepted call opens the microphone even when normal listening is off, and hang-up releases it', async () => {
  const { Ears } = await load('ears.js');
  let opened = 0;
  let stopped = 0;
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
    getUserMedia: async () => { opened++; return { getTracks: () => [{ stop: () => stopped++ }] }; },
  } } });
  globalThis.AudioContext = class {
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { fftSize: 0, getByteTimeDomainData() {} }; }
    close() { return Promise.resolve(); }
  };
  try {
    const ears = new Ears({ host: {}, capri: {}, panel: { say() {} }, voice: {}, brain: { lang: 'fr' }, speech: {} });
    assert.equal(ears.enabled, false);
    assert.equal(opened, 0, 'constructing the call listener does not activate the microphone');
    assert.equal(await ears.startCall(), true);
    assert.equal(opened, 1);
    assert.equal(ears.callActive, true);
    ears.endCall();
    assert.equal(ears.callActive, false);
    assert.equal(ears.stream, null);
    assert.equal(stopped, 1);
  } finally {
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete globalThis.navigator;
    delete globalThis.AudioContext;
  }
});

test('a microphone permission error fails call setup without pretending it is listening', async () => {
  const { Ears } = await load('ears.js');
  const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => { throw denied; } } } });
  try {
    const ears = new Ears({ host: {}, capri: {}, panel: { say() {} }, voice: {}, brain: { lang: 'fr' }, speech: {} });
    assert.equal(await ears.startCall(), false);
    assert.equal(ears.state, 'off');
    assert.equal(ears.lastMicError, denied);
  } finally {
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete globalThis.navigator;
  }
});

test('the mic you picked is asked for by id, and the default is used if it is gone', async () => {
  const { Ears } = await load('ears.js');
  const asked = [];
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async ({ audio }) => {
          asked.push(audio.deviceId?.exact || '');
          if (audio.deviceId) throw Object.assign(new Error('gone'), { name: 'OverconstrainedError' });
          return { getTracks: () => [] };
        },
      },
    },
  });
  globalThis.AudioContext = class {
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { fftSize: 0 }; }
    close() { return Promise.resolve(); }
  };
  try {
    const ears = new Ears({ host: {}, capri: {}, panel: { say() {} }, voice: {}, brain: { lang: 'ru' }, speech: {} });
    ears.configure({ ears: true, micDevice: 'usb-1' });
    assert.equal(await ears.openMic(), true);
    assert.deepEqual(asked, ['usb-1', '']);
    ears.shutMic();
  } finally {
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete globalThis.navigator;
    delete globalThis.AudioContext;
  }
});

test('a mic that will not open for the meter says nothing in a panel and stays on', async () => {
  const { Ears } = await load('ears.js');
  const said = [];
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => { throw Object.assign(new Error('Requested device not found'), { name: 'NotFoundError' }); } } },
  });
  try {
    const ears = new Ears({ host: {}, capri: {}, panel: { say: (m) => said.push(m) }, voice: {}, brain: { lang: 'ru' }, speech: {} });
    ears.configure({ ears: true });
    assert.equal(await ears.watch(true), false);
    assert.equal(said.length, 0, 'the ring says it itself');
    assert.equal(ears.enabled, true);
    await ears.watch(false);
    // pressing to talk is another matter: she tells you
    assert.equal(await ears.openMic(), false);
    assert.equal(said.length, 1);
    assert.equal(ears.enabled, false);
  } finally {
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete globalThis.navigator;
  }
});

test('her sounds go to the output picked, and fall back to the default if it is gone', async () => {
  const { Voice } = await load('voice.js');
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audiooutput', deviceId: 'default', label: 'Default - Speakers' },
          { kind: 'audiooutput', deviceId: 'spk', label: 'Speakers (Realtek)' },
          { kind: 'audiooutput', deviceId: 'hp', label: 'Headphones' },
          { kind: 'audiooutput', deviceId: 'communications', label: 'Comms' },
          { kind: 'audioinput', deviceId: 'mic', label: 'Mic' },
        ],
      },
    },
  });
  try {
    const v = new Voice();
    assert.deepEqual(await v.outputs(), [{ id: '', label: '' }, { id: 'spk', label: 'Speakers (Realtek)' }, { id: 'hp', label: 'Headphones' }]);
    const set = [];
    v.ctx = { setSinkId: async (id) => { set.push(id); if (id === 'gone') throw new Error('device not found'); } };
    assert.equal(await v.setSink('hp'), true);
    assert.equal(v.sink, 'hp');
    assert.equal(v.sinkError, '');
    assert.equal(await v.setSink('gone'), false);
    assert.deepEqual(set, ['hp', 'gone', ''], 'and the default instead');
    assert.match(v.sinkError, /not found/);
    // from her settings
    v.configure({ audioOut: 'spk' });
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(v.sink, 'spk');
    v.configure({ muted: true });
    assert.equal(v.muted, true);
  } finally {
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete globalThis.navigator;
  }
});

test('hearing your own mic on the output picked: needs the mic on, keeps it open until let go', async () => {
  const { Ears } = await load('ears.js');
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let stopped = 0;
  const sinks = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { stopped += 1; } }] }) } },
  });
  globalThis.AudioContext = class {
    setSinkId(id) { sinks.push(id); return Promise.resolve(); }
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { fftSize: 0, getByteTimeDomainData() {} }; }
    createGain() { return { gain: {}, connect() {} }; }
    get destination() { return {}; }
    close() { return Promise.resolve(); }
  };
  try {
    const ears = new Ears({ host: {}, capri: {}, panel: { say() {} }, voice: {}, brain: { lang: 'ru' }, speech: {} });
    assert.equal(await ears.monitor(true), false, 'the mic is off: nothing to hear');
    assert.equal(ears.monitorHeld, false);
    assert.equal(ears.watchers, 0, 'nothing left held');
    ears.configure({ ears: true, audioOut: 'hp' });
    assert.equal(await ears.monitor(true), true);
    assert.ok(ears.monitorCtx);
    assert.equal(ears.state, 'metering');
    assert.ok(sinks.includes('hp'), 'on the headphones');
    ears.configure({ ears: true, audioOut: 'spk' });
    assert.equal(sinks.at(-1), 'spk', 'and the output changes under it');
    // another microphone: the same job on it, and still heard
    ears.configure({ ears: true, audioOut: 'spk', micDevice: 'usb' });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(ears.monitorCtx, 'monitor resumed on the new mic');
    assert.equal(await ears.monitor(false), true);
    assert.equal(ears.monitorCtx, null);
    assert.equal(ears.state, 'off');
    assert.equal(ears.watchers, 0);
    assert.ok(stopped >= 1);
  } finally {
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete globalThis.navigator;
    delete globalThis.AudioContext;
  }
});

test('while the menu is open a prompt or a chat steps it aside, Claude\'s news waits, small talk is dropped', async () => {
  const { whileMenuOpen, Panel } = await load('panel.js');
  assert.equal(whileMenuOpen({ kind: 'alert' }), 'urgent');
  assert.equal(whileMenuOpen({ kind: 'info', chat: { send: 'x' } }), 'urgent');
  assert.equal(whileMenuOpen({ kind: 'info', guide: true }), 'urgent');
  assert.equal(whileMenuOpen({ kind: 'done' }), 'later');
  assert.equal(whileMenuOpen({ kind: 'error' }), 'later');
  assert.equal(whileMenuOpen({ kind: 'report' }), 'later');
  assert.equal(whileMenuOpen({ kind: 'info' }), 'drop');
  assert.equal(whileMenuOpen({ kind: 'idle' }), 'drop');
  assert.equal(whileMenuOpen({ kind: 'work' }), 'drop');

  // what waited is shown once the menu is shut (and not if it's stale)
  const said = [];
  const p = Object.create(Panel.prototype);
  p.say = (m) => said.push(m.line);
  p.held = { kind: 'done', line: 'отложено до открытия', heldAt: performance.now() };
  p.quiet = true; // (the menu opens: what was put aside for it stays put aside)
  assert.equal(p.quiet, true);
  assert.equal(p.held.line, 'отложено до открытия');
  p.held = { kind: 'done', line: 'готово', heldAt: performance.now() };
  p.quiet = false;
  assert.equal(p.quiet, false);
  assert.equal(p.held, null);
  await new Promise((r) => setTimeout(r, 450));
  assert.deepEqual(said, ['готово']);
  p.quiet = true;
  p.held = { kind: 'done', line: 'старое', heldAt: performance.now() - 3 * 60000 };
  p.quiet = false;
  await new Promise((r) => setTimeout(r, 450));
  assert.deepEqual(said, ['готово'], 'three minutes old: not worth saying');
});

test('a hologram says nothing, except a permission prompt, a chat or a setup panel you opened yourself', async () => {
  const { whileHologram } = await load('panel.js');
  assert.equal(whileHologram({ kind: 'alert' }), true, 'a permission prompt still reaches you');
  assert.equal(whileHologram({ kind: 'chat' }), true, 'so does a chat you opened');
  assert.equal(whileHologram({ kind: 'info', config: true }), true, 'and a setup panel you launched');
  assert.equal(whileHologram({ kind: 'info', guide: true }), false, 'a guide she starts on her own stays asleep');
  for (const kind of ['info', 'idle', 'work', 'done', 'error', 'report', 'remind']) {
    assert.equal(whileHologram({ kind }), false, kind);
  }
});

test('opening the menu over a panel: a passing line goes, Claude\'s news waits, a prompt and a chat stay', async () => {
  const { Panel } = await load('panel.js');
  const make = (current) => {
    const p = Object.create(Panel.prototype);
    Object.assign(p, { current, el: { hidden: false }, suspended: false, leaving: false, held: null, hid: 0 });
    p.hide = () => { p.hid += 1; };
    return p;
  };
  const park = (current) => { const p = make(current); p.park(); return p; };
  assert.equal(park({ kind: 'info' }).hid, 1);
  assert.equal(park({ kind: 'idle' }).held, null);
  const done = park({ kind: 'done', line: 'готово' });
  assert.equal(done.hid, 1);
  assert.equal(done.held.line, 'готово', 'kept for after');
  assert.equal(park({ kind: 'error', line: 'упало' }).held.line, 'упало');
  assert.equal(park({ kind: 'alert' }).hid, 0, 'a permission prompt stays');
  assert.equal(park({ kind: 'info', chat: { send: 'x' } }).hid, 0, 'her chat stays');
  assert.equal(park({ kind: 'info', guide: true }).hid, 0, 'her guide stays');
  assert.equal(park(null).hid, 0);
});

test('turning conversation off keeps the mic for the meter; a finished turn closes it unless the meter wants it', async () => {
  const { Ears } = await load('ears.js');
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let stopped = 0;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { stopped += 1; } }] }) } },
  });
  globalThis.AudioContext = class {
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { fftSize: 0, getByteTimeDomainData() {} }; }
    close() { return Promise.resolve(); }
  };
  globalThis.MediaRecorder = class {
    static isTypeSupported() { return false; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; } // (no onstop: no transcription here)
  };
  let ears;
  try {
    ears = new Ears({ host: {}, capri: {}, panel: { say() {} }, voice: {}, brain: { lang: 'ru' }, speech: {} });
    ears.configure({ ears: true, converse: true });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ears.state, 'idle');
    await ears.watch(true); // the menu's meter, while she listens anyway
    ears.configure({ ears: true, converse: false });
    assert.equal(ears.state, 'metering', 'the meter still has its mic');
    assert.ok(ears.stream);
    assert.equal(stopped, 0);
    await ears.watch(false);
    assert.equal(ears.state, 'off', 'and let go with the meter');
    assert.equal(stopped, 1);

    // press-to-talk: the mic closes after the turn, unless the meter is on
    await ears.listenOnce();
    assert.equal(ears.single, true);
    ears.finish(); // (what the vad does when you go quiet; then the answer comes back)
    ears.afterTurn();
    assert.equal(ears.state, 'off');
    await ears.watch(true);
    await ears.listenOnce();
    ears.finish();
    ears.afterTurn();
    assert.equal(ears.state, 'metering');
    await ears.watch(false);
    assert.equal(ears.state, 'off');

    // conversation off while no menu is open: closed
    ears.configure({ ears: true, converse: true });
    await new Promise((r) => setTimeout(r, 10));
    ears.configure({ ears: true, converse: false });
    assert.equal(ears.state, 'off');
  } finally {
    ears?.shutMic(); // (a failed assert must not leave the vad timer running)
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete globalThis.navigator;
    delete globalThis.AudioContext;
    delete globalThis.MediaRecorder;
  }
});

test('the AI tab lists the same services the main process knows, and which of them take a key', async () => {
  const { PROVIDERS, GROUPS, needsKey, isLocal } = await load('brain-providers.js');
  const main = require('../src/main/llm.js').PROVIDERS;
  assert.deepEqual(Object.keys(PROVIDERS).sort(), Object.keys(main).sort());
  for (const [id, p] of Object.entries(PROVIDERS)) {
    assert.ok(GROUPS.includes(p.group), id);
    // a service that has a key variable in the main process takes a key here too
    assert.equal(needsKey(id), Boolean(main[id].env), id);
    assert.equal(isLocal(id), Boolean(main[id].local), id);
  }
  assert.equal(PROVIDERS.anthropic.group, 'claude');
  assert.equal(main.anthropic.kind, 'anthropic');
  const { lifeLines } = await load('lines-life.js');
  for (const lang of ['ru', 'en']) {
    const b = lifeLines(lang).ring.brain;
    for (const id of Object.keys(PROVIDERS)) assert.equal(b.providers[id]?.length, 2, `${lang} ${id}`);
    for (const g of GROUPS) assert.ok(b.groups[g], `${lang} ${g}`);
  }
});

test('where you stand in the bond: the next level, how far, and what is missing', async () => {
  const { progressOf, LEVEL_AT } = await load('bond.js');
  assert.equal(LEVEL_AT.length, 5);
  let p = progressOf({ talks: 0, days: 0 });
  assert.equal(p.level, 0);
  assert.equal(p.next, 1);
  assert.equal(p.needTalks, 12);
  assert.equal(p.fraction, 0);
  p = progressOf({ talks: 6, days: 1 });
  assert.equal(p.fraction, 0.5);
  p = progressOf({ talks: 143, days: 6, style: { n: 0, hostile: 0 } });
  assert.equal(p.level, 2);
  assert.equal(p.next, 3);
  assert.equal(p.needTalks, 250 - 143);
  assert.equal(p.needDays, 4);
  assert.ok(p.fraction > 0.3 && p.fraction < 0.5, String(p.fraction));
  p = progressOf({ talks: 900, days: 40, style: { n: 0, hostile: 0 } });
  assert.equal(p.level, 4);
  assert.equal(p.next, null);
  assert.equal(p.fraction, 1);
  // plenty of time, but rude: held back, and it says so
  p = progressOf({ talks: 900, days: 40, style: { n: 50, hostile: 0.4 } });
  assert.equal(p.level, 1);
  assert.equal(p.held, true);
});

test('her notebook can be edited by hand: remove, add, dials', async () => {
  const bond = await load('bond.js');
  const host = { saved: null, bondSave: (d) => { host.saved = d; } };
  const b = new bond.Bond({ host, brain: { lang: 'ru', custom: {} }, heart: null });
  b.data.notes = { facts: ['a one', 'b two'], likes: ['кофе'], dislikes: ['спорт'], style: 'коротко', us: 'друзья' };
  b.removeNote('facts', 'a one');
  assert.deepEqual(b.data.notes.facts, ['b two']);
  b.removeNote('style');
  assert.equal(b.data.notes.style, '');
  assert.equal(b.addNote('likes', '  спорт  '), true);
  assert.deepEqual(b.data.notes.likes, ['спорт', 'кофе']);
  assert.deepEqual(b.data.notes.dislikes, [], 'liked now, so not disliked');
  assert.equal(b.addNote('facts', 'мой пароль 1234 абв'), false, 'a password is not kept');
  assert.equal(b.addNote('facts', 'x'), false);
  assert.equal(b.addNote('style', 'нельзя'), false, 'only facts, likes and dislikes by hand');
  b.setTune('short', 5);
  assert.equal(b.data.tune.short, 1);
  b.setTune('nope', 0.5);
  assert.equal('nope' in b.data.tune, false);
  b.save(true);
  assert.equal(host.saved.tune.short, 1);
});

test('every sector has a title in the languages that have her menu, and all the strings she needs', async () => {
  const { lifeLines } = await load('lines-life.js');
  const { ORDER } = await load('ring-tabs.js');
  const shape = (o, p = '') => (o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => shape(v, `${p}${k}.`)) : [p]);
  const ru = lifeLines('ru').ring;
  const en = lifeLines('en').ring;
  for (const id of ORDER) assert.ok(ru.tabs[id] && en.tabs[id], id);
  assert.deepEqual(shape(ru).sort(), shape(en).sort(), 'the same strings in both languages');
  for (const key of ['hearing', 'quiet', 'sensitivity', 'device', 'level']) assert.ok(ru.mic[key] && en.mic[key], key);
  assert.equal(ru.bond.tune.short.length, 2);
});

test('mod import and management are in the Mods tab, not Colours', async () => {
  const previousDocument = globalThis.document;
  try {
    globalThis.document = {
      createElement: (tag) => ({
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        children: [],
        attributes: {},
        dataset: {},
        style: { setProperty() {} },
        append(...nodes) { this.children.push(...nodes); },
        replaceChildren(...nodes) { this.children = nodes; },
        addEventListener() {},
        setAttribute(name, value) { this.attributes[name] = value; },
      }),
      createTextNode: (text) => ({ textContent: text }),
    };
    const { TABS } = await load('ring-tabs.js');
    const { lifeLines } = await load('lines-life.js');
    const ctx = {
      t: lifeLines('en').ring,
      cfg: { colourTheme: 'classic' },
      state: {},
      host: {
        modsList: async () => ({ ok: true, mods: [
          { id: 'party-hat', name: 'Party Hat', kind: 'appearance', enabled: false },
          { id: 'chill', name: 'Chill', kind: 'music', enabled: false, trackCount: 3, preview: { kind: 'music', trackCount: 3 } },
        ] }),
      },
      actions: { run() {} },
      set() {},
      refresh() {},
      hide() {},
    };
    const textOf = (node) => [node.textContent || '', ...(node.children || []).map(textOf)].join(' ');
    const colours = TABS.colours.render(ctx);
    assert.doesNotMatch(textOf(colours), /Import \.capri-mod|Appearance mods/);

    const mods = TABS.mods.render(ctx);
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(textOf(mods), /Import \.capri-mod/);
    assert.match(textOf(mods), /Create colour mode/);
    assert.match(textOf(mods), /Create accessory mode/);
    assert.match(textOf(mods), /Appearance mods/);
    assert.match(textOf(mods), /Party Hat/);

    // Her cut-out previews a mode that changes how she looks; a music mode changes nothing, so its
    // card carries no picture of her at all (only its name and track count).
    const withClass = (node, name, out = []) => {
      if (!node || typeof node !== 'object') return out;
      if (String(node.className || '').split(' ').includes(name)) out.push(node);
      for (const child of node.children || []) withClass(child, name, out);
      return out;
    };
    assert.match(textOf(mods), /Chill · 3 tracks/, 'the music mode is still listed');
    assert.equal(withClass(mods, 'ring__mod-preview-base').length, 1, 'only the appearance mode previews her');
  } finally {
    globalThis.document = previousDocument;
  }
});

test('circular menu character tab renders explicit emotional log and supports independent cancellation', async () => {
  const prevDoc = globalThis.document;
  try {
    globalThis.document = {
      createElement: (tag) => {
        const elem = {
          tagName: tag.toUpperCase(),
          className: '',
          _text: '',
          get textContent() { return elem._text; },
          set textContent(value) { elem._text = String(value); },
          children: [],
          attributes: {},
          style: { setProperty() {} },
          append(...nodes) { elem.children.push(...nodes); },
          addEventListener() {},
          setAttribute(k, v) { elem.attributes[k] = v; },
        };
        return elem;
      },
      createTextNode: (txt) => ({ textContent: txt }),
    };
    const { TABS } = await load('ring-tabs.js');
    const { lifeLines } = await load('lines-life.js');
    // Every switch the card shows has a word in her three languages.
    for (const language of ['fr', 'en', 'ru']) {
      const words = lifeLines(language).ring.character;
      for (const key of ['pcReact', 'breaks', 'life', 'musicAware', 'dj', 'learn']) {
        assert.ok(typeof words[key] === 'string' && words[key], `${language}: ${key}`);
      }
    }
    let calmed = false;
    let jealCleared = false;
    const configPatches = [];
    const cleanups = [];
    const ctx = {
      t: lifeLines('fr').ring,
      lang: 'fr',
      cfg: { emotions: true, jealous: true, closePages: true, pcReact: true, breaks: false },
      host: { platform: 'win32' },
      state: {},
      heart: {
        getJournal: () => ({
          mood: 'angry',
          level: 0.7,
          startedAt: Date.now() - 120000,
          origin: 'chat',
          reasonTag: 'insult',
          reasonDetail: 'tu es un bot',
          canCancel: true,
        }),
        calm: () => { calmed = true; },
      },
      jealousy: {
        getJournal: () => ({
          enabled: true,
          active: true,
          paused: false,
          pauseRemainingMs: 0,
          rival: 'ChatGPT',
          origin: 'page',
          startedAt: Date.now() - 60000,
          reason: 'ChatGPT — Chat with AI',
          canCancel: true,
        }),
        clear: () => { jealCleared = true; },
      },
      actions: { run: () => {} },
      set: (patch) => configPatches.push(patch),
      refresh: () => {},
      onLeave: (cleanup) => cleanups.push(cleanup),
    };
    const rendered = TABS.character.render(ctx);
    assert.ok(rendered);
    assert.ok(rendered.children.length > 0);
    const findControl = (node, label) => {
      if (node.attributes?.['aria-label'] === label) return node;
      for (const child of node.children || []) {
        const found = findControl(child, label);
        if (found) return found;
      }
      return null;
    };
    const jealousyToggle = findControl(rendered, ctx.t.journal.jealousyToggle);
    const closePagesToggle = findControl(rendered, ctx.t.journal.closePagesToggle);
    assert.equal(jealousyToggle.attributes['aria-checked'], 'true');
    assert.equal(jealousyToggle.disabled, false);
    assert.equal(closePagesToggle.attributes['aria-checked'], 'true');
    assert.equal(closePagesToggle.disabled, false);

    // The two switches her tray menu also shows read the same config keys here: one state, two menus.
    assert.equal(findControl(rendered, ctx.t.character.pcReact).attributes['aria-checked'], 'true');
    assert.equal(findControl(rendered, ctx.t.character.breaks).attributes['aria-checked'], 'false');

    ctx.host.platform = 'darwin';
    const macPlatform = TABS.character.render(ctx);
    const macJealousyToggle = findControl(macPlatform, ctx.t.journal.jealousyToggle);
    const macClosePagesToggle = findControl(macPlatform, ctx.t.journal.closePagesToggle);
    assert.equal(macJealousyToggle.attributes['aria-checked'], 'true');
    assert.equal(macJealousyToggle.disabled, false);
    assert.equal(macClosePagesToggle.attributes['aria-checked'], 'false');
    assert.equal(macClosePagesToggle.disabled, true);

    ctx.host.platform = 'linux';
    const unsupportedPlatform = TABS.character.render(ctx);
    const linuxJealousyToggle = findControl(unsupportedPlatform, ctx.t.journal.jealousyToggle);
    const disabledClosePagesToggle = findControl(unsupportedPlatform, ctx.t.journal.closePagesToggle);
    assert.equal(linuxJealousyToggle.attributes['aria-checked'], 'true');
    assert.equal(linuxJealousyToggle.disabled, false);
    assert.equal(disabledClosePagesToggle.attributes['aria-checked'], 'false');
    assert.equal(disabledClosePagesToggle.disabled, true);

    const findByClass = (node, className) => {
      if (node.className.split(' ').includes(className)) return node;
      for (const child of node.children || []) {
        const found = findByClass(child, className);
        if (found) return found;
      }
      return null;
    };
    assert.equal(findByClass(rendered, 'ring__journal-duration-mood').textContent, '2 min');
    assert.equal(findByClass(rendered, 'ring__journal-duration-jealousy').textContent, '1 min');
    for (const cleanup of cleanups) cleanup();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('circular menu adds a reminder using a valid local date-time value', async () => {
  const prevDoc = globalThis.document;
  try {
    globalThis.document = {
      createElement: (tag) => {
        const elem = {
          tagName: tag.toUpperCase(),
          className: '',
          textContent: '',
          children: [],
          attributes: {},
          listeners: {},
          style: { setProperty() {} },
          append(...nodes) { elem.children.push(...nodes); },
          addEventListener(type, listener) { elem.listeners[type] = listener; },
          setAttribute(k, v) { elem.attributes[k] = v; },
        };
        return elem;
      },
    };
    const { TABS } = await load('ring-tabs.js');
    const { lifeLines } = await load('lines-life.js');
    const { Reminders } = await load('reminders.mjs');
    const host = {
      setConfig(patch) { this.config = { ...this.config, ...patch }; },
      getConfig() { return this.config || { reminders: [] }; },
      platform: 'win32',
    };
    const reminders = new Reminders({ host, list: [] });
    let focusedInput = null;
    const ctx = {
      t: lifeLines('fr').ring,
      lang: 'fr',
      cfg: {},
      host,
      state: {
        reminderDraft: {
          at: Date.parse('2026-03-15T14:00:00Z'),
          text: '',
          timeZone: 'Europe/Paris',
          recurrence: null,
        },
      },
      reminders,
      actions: {},
      set() {},
      refresh() {},
      hide() {},
      focus(input) { focusedInput = input; },
    };
    const rendered = TABS.more.render(ctx);
    const find = (node, predicate) => {
      if (predicate(node)) return node;
      for (const child of node.children || []) {
        const match = find(child, predicate);
        if (match) return match;
      }
      return null;
    };
    const form = find(rendered, (node) => node.tagName === 'FORM');
    const inputs = [];
    const collectInputs = (node) => {
      if (node.tagName === 'INPUT') inputs.push(node);
      for (const child of node.children || []) collectInputs(child);
    };
    collectInputs(form);

    assert.equal(inputs[0].required, true);
    assert.equal(inputs[1].required, true);
    assert.equal(inputs[1].value, '2026-03-15T15:00');
    assert.equal(focusedInput, inputs[0], 'the ring takes keyboard focus for reminder entry');
    inputs[0].value = 'prendre les clés';
    inputs[1].value = '2026-03-16T08:30';
    form.listeners.submit({ preventDefault() {} });

    assert.equal(host.getConfig().reminders.length, 1);
    assert.equal(host.getConfig().reminders[0].text, 'prendre les clés');
    assert.equal(host.getConfig().reminders[0].at, Date.parse('2026-03-16T07:30:00Z'));
    assert.equal(host.getConfig().reminders[0].timeZone, 'Europe/Paris');
  } finally {
    if (prevDoc) globalThis.document = prevDoc;
    else delete globalThis.document;
  }
});

test('reminder notification becomes visible and can be dismissed', async () => {
  const { Panel } = await load('panel.js');
  const line = { textContent: '' };
  const attrs = new Map([['hidden', '']]);
  const notice = {
    hidden: true,
    querySelector: (selector) => (selector === '.notice__line' ? line : null),
    setAttribute(name, value) {
      attrs.set(name, value);
      if (name === 'hidden') notice.hidden = true;
    },
    removeAttribute() {
      attrs.delete('hidden');
    },
    getBoundingClientRect: () => ({ x: 10, y: 10, width: 300, height: 80 }),
  };
  const panel = Object.create(Panel.prototype);
  let interactive = false;
  panel.noticeEl = notice;
  panel.onNotice = (visible) => { interactive = visible; };
  panel.noticeSound = {
    pause() {},
    play: () => Promise.resolve(),
    currentTime: 0,
  };

  panel.notice({ line: 'Rappel terminé : prendre les clés' });
  assert.equal(notice.hidden, false);
  assert.equal(line.textContent, 'Rappel terminé : prendre les clés');
  assert.equal(interactive, true);

  panel.hideNotice();
  assert.equal(notice.hidden, true);
  assert.equal(interactive, false);
});

test('her circular menu cannot be opened while she is a hologram', async () => {
  const touched = [];
  const fakeEl = () => ({
    hidden: false,
    replaceChildren() { touched.push('replaceChildren'); },
    append() { touched.push('append'); },
  });
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
  };
  globalThis.document = {
    getElementById: () => fakeEl(),
    createElement: () => fakeEl(),
    createElementNS: () => fakeEl(),
  };
  globalThis.window = { innerWidth: 1600, innerHeight: 900, addEventListener() {}, removeEventListener() {} };
  try {
    const { Ring } = await load('ring.js');
    const capri = { hologram: true, scale: 0.8, pos: { x: 800, y: 700 } };
    const parked = [];
    const ring = new Ring({ host: {}, capri, panel: { park() { parked.push(1); }, hide() {} } });

    ring.toggle();
    assert.equal(ring.open, false, 'right-clicking a recording opens nothing');

    ring.show('brain');
    assert.equal(ring.open, false, 'and asking for a card does not either');
    assert.equal(ring.tab, 'bond', 'her card is still the one she had');
    assert.deepEqual(parked, [], 'her panel was not pushed aside');
    assert.deepEqual(touched, [], 'and nothing was drawn round her');
  } finally {
    if (previous.document) globalThis.document = previous.document;
    else delete globalThis.document;
    if (previous.window) globalThis.window = previous.window;
    else delete globalThis.window;
  }
});

// ---- the keyboard on the ring (A7) ----

function fakeSector(tab) {
  const classes = new Set();
  const attrs = new Map();
  const handlers = new Map();
  return {
    dataset: { tab },
    focused: false,
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle(name, on) {
        if (on === undefined) return classes.has(name) ? classes.delete(name) : classes.add(name);
        if (on) classes.add(name); else classes.delete(name);
      },
    },
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
    addEventListener(type, fn) {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(fn);
    },
    blur() { for (const fn of handlers.get('blur') || []) fn(); },
    focus() { this.focused = true; },
  };
}

test('the ring\'s keys: arrows go round the sectors, Home and End to its ends', async () => {
  const { ringKeyTarget } = await load('ring.js');
  const tabs = ['bond', 'brain', 'mic', 'senses'];
  assert.equal(ringKeyTarget({ key: 'ArrowRight', tabs, tab: 'bond' }), 'brain');
  assert.equal(ringKeyTarget({ key: 'ArrowDown', tabs, tab: 'bond' }), 'brain');
  assert.equal(ringKeyTarget({ key: 'ArrowRight', tabs, tab: 'senses' }), 'bond', 'round the end');
  assert.equal(ringKeyTarget({ key: 'ArrowLeft', tabs, tab: 'bond' }), 'senses');
  assert.equal(ringKeyTarget({ key: 'ArrowUp', tabs, tab: 'brain' }), 'bond');
  assert.equal(ringKeyTarget({ key: 'Home', tabs, tab: 'mic' }), 'bond');
  assert.equal(ringKeyTarget({ key: 'End', tabs, tab: 'bond' }), 'senses');
  assert.equal(ringKeyTarget({ key: 'Tab', tabs, tab: 'bond' }), null, 'Tab is not the ring\'s: it goes into the card');
  assert.equal(ringKeyTarget({ key: 'Enter', tabs, tab: 'bond' }), null, 'Enter opens the focused sector');
  assert.equal(ringKeyTarget({ key: 'Escape', tabs, tab: 'bond' }), null, 'Escape closes the ring');
  assert.equal(ringKeyTarget({ key: 'ArrowRight', tabs, tab: 'gone' }), 'brain', 'a tab that is no longer there starts at the top');
  assert.equal(ringKeyTarget({ key: 'ArrowRight', tabs: [], tab: 'bond' }), null);
  assert.equal(ringKeyTarget({ key: 'ArrowRight', tabs: null, tab: 'bond' }), null);
});

test('a form in a card keeps its own keys, anything else is the ring\'s', async () => {
  const { Ring } = await load('ring.js');
  const ring = Object.create(Ring.prototype);
  assert.equal(ring.isTyping({ tagName: 'INPUT' }), true);
  assert.equal(ring.isTyping({ tagName: 'TEXTAREA' }), true);
  assert.equal(ring.isTyping({ tagName: 'SELECT' }), true);
  assert.equal(ring.isTyping({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(ring.isTyping({ tagName: 'BUTTON' }), false);
  assert.equal(ring.isTyping({ tagName: 'svg' }), false);
  assert.equal(ring.isTyping(null), false);
});

test('the ring is one tab stop: the open sector is the one Tab lands on, and it says so', async () => {
  const { Ring } = await load('ring.js');
  const tabs = ['bond', 'brain', 'mic', 'senses', 'character', 'colours', 'mods', 'voice', 'more', 'chat'];
  const sectors = tabs.map(fakeSector);
  const ring = Object.create(Ring.prototype);
  ring.root = { querySelectorAll: (selector) => (selector === '.ring__sector' ? sectors : []) };

  ring.markSelected('voice');
  for (const sector of sectors) {
    const on = sector.dataset.tab === 'voice';
    assert.equal(sector.getAttribute('tabindex'), on ? '0' : '-1', `one stop: ${sector.dataset.tab}`);
    assert.equal(sector.getAttribute('aria-current'), on ? 'true' : null, `what is read out: ${sector.dataset.tab}`);
    assert.equal(sector.classList.contains('is-on'), on, `what is lit: ${sector.dataset.tab}`);
  }
  assert.equal(sectors.filter((s) => s.getAttribute('tabindex') === '0').length, 1, 'never two stops for one ring');
});

test('the sector the keyboard moved to takes the keyboard, and shows it until it is left', async () => {
  const { Ring } = await load('ring.js');
  const brain = fakeSector('brain');
  const asked = [];
  const ring = Object.create(Ring.prototype);
  ring.focused = false;
  ring.host = { focusOverlay: (on) => asked.push(on) };
  ring.root = { querySelector: (selector) => (selector === '.ring__sector[data-tab="brain"]' ? brain : null) };

  ring.focusSector('brain');
  assert.deepEqual(asked, [true], 'the overlay takes the keyboard only when a key is used');
  assert.equal(ring.focused, true, 'and gives it back when the ring closes');
  assert.equal(brain.focused, true);
  assert.equal(brain.classList.contains('is-kbd'), true, 'the sector you are on is visible');
  brain.blur();
  assert.equal(brain.classList.contains('is-kbd'), false, 'the mark goes when it is left');

  ring.root = { querySelector: () => null };
  ring.focusSector('gone'); // (nothing to focus: no throw, no keyboard taken)
  assert.deepEqual(asked, [true]);
});
