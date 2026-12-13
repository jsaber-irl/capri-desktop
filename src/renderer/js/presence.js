// Her presence: how big she is (Tiny to Giant), where she goes when she rides your pointer, which of
// your windows she wanders to, and how quiet she is. Plain functions of the config, the pointer and
// the windows the watcher reports, so all of it is tested without a screen
// (tests/presence.test.js). The overlay keeps the pieces: this file decides, the app moves her.
//
// Her position is her feet, in the overlay's pixels, as everywhere else (ledges.js, capri.js).

import { SpriteRenderer } from './sprite.js';

const MARGIN = 8;         // the closest she comes to the edge of the screen
const RIDE_MS = 250;      // the pointer is followed again at most this often
const HOLD_MS = 700;      // after her own move, the pointer lets her be this long
const IDLE_MS = 45000;    // this long with nothing to do: she wanders to a window
const WANDER_MS = 60000;  // ...and not more than once a minute
const MIN_WINDOW = { w: 240, h: 160 }; // a window she can wander to
const SEAT_OVERLAP = 2;   // her feet just over the top edge: she looks like she sits on it

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => (Number.isFinite(v) ? v : null);
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

// The five sizes her menu offers, from Tiny to Giant.
export const SIZES = Object.freeze(
  [
    { id: 'tiny', scale: 0.35, glyph: 'T' },
    { id: 'small', scale: 0.45, glyph: 'S' },
    { id: 'medium', scale: 0.6, glyph: 'M' },
    { id: 'large', scale: 0.8, glyph: 'L' },
    { id: 'giant', scale: 1, glyph: 'G' },
  ].map((size) => Object.freeze(size)),
);

// Which of the five her configured scale is (a scale from an older settings file still lands on one).
export function sizeFor(scale) {
  const s = num(scale);
  if (s === null) return 'medium';
  let best = SIZES[2];
  for (const size of SIZES) if (Math.abs(size.scale - s) < Math.abs(best.scale - s)) best = size;
  return best.id;
}

export function scaleFor(id) {
  const size = SIZES.find((z) => z.id === id);
  return size ? size.scale : null;
}

// Where her feet go so she rides the pointer: beside it, her head near it, never on it. `offset` 0..1
// moves her from right beside the pointer (0) to a little further below it (1).
export function ridePoint({ point, view, size, offset = 0.5 } = {}) {
  if (!point || !view || !size) return null;
  const vw = num(view.width ?? view.w);
  const vh = num(view.height ?? view.h);
  if (vw === null || vh === null || num(size.width) === null || num(size.height) === null) return null;
  const k = clamp(num(Number(offset)) ?? 0.5, 0, 1);
  const side = size.width * (0.18 + 0.22 * k);   // to her right
  const below = size.height * (0.35 + 0.45 * k); // her feet under the pointer
  return {
    x: clamp(point.x + side, MARGIN, Math.max(MARGIN, vw - MARGIN - size.width)),
    y: clamp(point.y + below, MARGIN, Math.max(MARGIN, vh - MARGIN - size.height)),
  };
}

// A window she can wander to: a real one, big enough, on this screen, with room above it for her.
// She sits on its top edge, centred, and the whole sprite stays in view.
export function seatBetween({ windows, view, size, random = Math.random } = {}) {
  if (!Array.isArray(windows) || !view || !size) return null;
  const vw = num(view.width ?? view.w);
  const vh = num(view.height ?? view.h);
  if (vw === null || vh === null || num(size.width) === null || num(size.height) === null) return null;
  const roomAbove = size.height - SEAT_OVERLAP + MARGIN;
  const seats = [];
  for (const win of windows) {
    if (!win || win.minimized) continue;
    if (num(win.w) === null || num(win.h) === null || win.w < MIN_WINDOW.w || win.h < MIN_WINDOW.h) continue;
    // anything of it on this screen, and no window that is not there at all
    if (win.x >= vw || win.x + win.w <= 0 || win.y >= vh || win.y + win.h <= 0) continue;
    if (win.y < roomAbove) continue; // no room above it for her
    const y = clamp(win.y + SEAT_OVERLAP, MARGIN, vh - MARGIN);
    const x = clamp(win.x + win.w / 2 - size.width / 2, MARGIN, Math.max(MARGIN, vw - MARGIN - size.width));
    seats.push({ id: win.id, x, y });
  }
  if (!seats.length) return null;
  const r = clamp(num(Number(random())) ?? 0, 0, 0.999);
  return seats[Math.floor(r * seats.length)];
}

// What she may say: `life` is what she says on her own, and the Quiet switch silences it. A reply to
// something you asked is an `answer`, and a permission request, reminder or error is an `alert`: both
// still come through, because staying quiet never means going deaf.
export const QUIET_KINDS = Object.freeze(['life', 'answer', 'alert']);

export function quietAllows({ quiet, kind } = {}) {
  if (quiet !== true) return true;
  return kind !== 'life';
}

// The orders she understands, in her three languages: "go to sleep", and how to bring her back.
export const PHRASES = Object.freeze({
  sleep: Object.freeze({
    fr: ['va dormir', 'va te coucher', 'dors', 'mets-toi en veille', 'mets toi en veille', 'fais dodo', 'endors-toi', 'au lit'],
    en: ['go to sleep', 'go to bed', 'sleep', 'take a nap', 'sleep now'],
    ru: ['иди спать', 'спать', 'отправляйся спать', 'ложись спать', 'спи'],
  }),
  wake: Object.freeze({
    fr: ['réveille-toi', 'réveille toi', 'reveille-toi', 'reveille toi', 'debout', 'lève-toi', 'leve toi'],
    en: ['wake up', 'get up', 'wake', 'rise and shine'],
    ru: ['проснись', 'вставай', 'просыпайся'],
  }),
  quiet: Object.freeze({
    fr: ['tais-toi', 'tais toi', 'chut', 'fais silence', 'mode silencieux', 'silence'],
    en: ['quiet', 'be quiet', 'shush', 'hush', 'silence', 'quiet please'],
    ru: ['тихо', 'замолчи', 'помолчи', 'тишина'],
  }),
  loud: Object.freeze({
    fr: ['parle', 'tu peux parler', 'tu peux reparler'],
    en: ['you can talk', 'talk again', 'talk to me', 'speak'],
    ru: ['говори', 'можешь говорить', 'говори снова'],
  }),
});

// A sentence that says what it does not want ("I can't sleep") is not an order.
const NEGATIONS = Object.freeze(['not', 'no', 'never', 'cannot', 'cant', 'dont', 'wont', 'isnt', 'aint',
  'pas', 'jamais', 'non', 'не', 'нет', 'никогда']);
const VERBS = ['sleep', 'wake', 'quiet', 'loud'];
const MAX_WORDS = 6; // longer than this is talk about it, not an order to her

// Words only, accents and case gone, apostrophes joined: "Réveille-toi !" -> ['reveille', 'toi'].
function words(text) {
  return String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

function findPhrase(tokens, phrase) {
  const want = words(phrase);
  if (!want.length) return -1;
  for (let i = 0; i + want.length <= tokens.length; i++) {
    let same = true;
    for (let j = 0; j < want.length; j++) if (tokens[i + j] !== want[j]) { same = false; break; }
    if (same) return i;
  }
  return -1;
}

// 'sleep' | 'wake' | 'quiet' | 'loud' | null, from what you said to her.
export function parsePresence(text) {
  const tokens = words(text);
  if (!tokens.length || tokens.length > MAX_WORDS) return null;
  for (const verb of VERBS) {
    for (const phrases of Object.values(PHRASES[verb])) {
      for (const phrase of phrases) {
        const at = findPhrase(tokens, phrase);
        if (at < 0) continue;
        // "I can't sleep", "je ne peux pas dormir": a refusal, not an order
        if (tokens.slice(0, at).some((w) => NEGATIONS.includes(w))) return null;
        return verb;
      }
    }
  }
  return null;
}

// The piece the overlay owns: one step per tick, and the switches it reads from her config.
export class Presence {
  constructor({ host, capri, panel } = {}) {
    this.host = host;
    this.capri = capri;
    this.panel = panel;
    this.ride = false;
    this.wanderWindows = false;
    this.quiet = false;
    this.rideOffset = 0.5;
    this.lang = 'en';
    this.scale = 0.6;
    this.size = 'medium';
    this.cursor = null;      // the last pointer the app saw
    this.idleSince = null;   // since when she has nothing to do (null: she is busy)
    this.lastRide = -Infinity;
    this.lastWander = -Infinity;
    this.holdUntil = 0;      // the pointer waits until then (her own move, just ended)
    this.away = false;       // she was out of the pointer's reach a moment ago
    this.seat = null;        // the window she wandered onto
    this.timer = 0;
  }

  configure(cfg = {}) {
    this.ride = cfg.ride === true;
    this.wanderWindows = cfg.wanderWindows === true;
    this.quiet = cfg.quiet === true;
    this.lang = cfg.lang || this.lang;
    const scale = num(Number(cfg.scale));
    if (scale !== null) this.scale = scale;
    this.size = sizeFor(this.scale); // (the menu's radio reads this)
    const offset = num(Number(cfg.rideOffset));
    if (offset !== null) this.rideOffset = clamp(offset, 0, 1);
    if (!this.ride && !this.wanderWindows) this.idleSince = null;
  }

  allows(kind) {
    return quietAllows({ quiet: this.quiet, kind });
  }

  setQuiet(on) {
    this.quiet = on === true;
    this.panel?.setQuiet?.(this.quiet);
    return this.quiet;
  }

  start(interval = RIDE_MS) {
    this.stop();
    this.timer = setInterval(() => this.tick(now(), null), interval);
    return this;
  }

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
  }

  // Nothing to do: standing or sitting, and not in the middle of something.
  idle() {
    const stance = this.capri?.stance;
    return (stance === 'stand' || stance === 'sit') && this.capri?.busy !== true;
  }

  // In the middle of a move of her own: a teleport, a fall, a window she is walking to its new
  // place, or a job of hers. The pointer must not take her away from it.
  outOfReach() {
    const capri = this.capri;
    if (!capri) return true;
    if (capri.hidden === true || capri.stowed === true || capri.dormant === true || capri.hologram === true) return true;
    if (capri.holding || capri.dragging === true) return true; // moving one of your windows, or in your hand
    return !this.idle(); // a fall, a handstand, a peek, a job
  }

  view() {
    const v = this.capri?.view;
    if (!v) return null;
    return { width: num(v.width) ?? num(v.w), height: num(v.height) ?? num(v.h) };
  }

  sprite() {
    return SpriteRenderer.cssSize(this.scale || 0.6);
  }

  // One step, from the app: ride the pointer, or wander to a window when she has been idle a while.
  tick(at = 0, cursor = null) {
    if (cursor) this.cursor = cursor;
    const when = num(at) ?? 0;
    if (!this.capri) return;
    if (this.outOfReach()) {
      // her own move: the pointer never overwrites it, and gives her a moment after it ends
      this.away = true;
      this.holdUntil = when + HOLD_MS;
      this.idleSince = null;
      return;
    }
    if (this.away) { // the move is over: she keeps the place it gave her for a moment
      this.away = false;
      this.holdUntil = Math.max(this.holdUntil, when + HOLD_MS);
    }
    if (this.idleSince === null) this.idleSince = when;
    if (this.ride) {
      if (this.cursor && when >= this.holdUntil && when - this.lastRide >= RIDE_MS) {
        this.moveTo(ridePoint({ point: this.cursor, view: this.view(), size: this.sprite(), offset: this.rideOffset }), when, 'ride');
      }
      return; // riding the pointer: no wandering while she is on it
    }
    if (this.wanderWindows && when - this.idleSince >= IDLE_MS && when - this.lastWander >= WANDER_MS) this.wander(when);
  }

  moveTo(at, when, why) {
    if (!at || !this.capri?.pos) return false;
    if (Math.abs(this.capri.pos.x - at.x) < 0.5 && Math.abs(this.capri.pos.y - at.y) < 0.5) {
      // already there: nothing to do (a still pointer does not redraw her every 250 ms)
      if (why === 'ride') this.lastRide = when;
      return false;
    }
    this.capri.pos.x = at.x;
    this.capri.pos.y = at.y;
    this.capri.place?.();
    if (why === 'ride') this.lastRide = when;
    else this.lastWander = when;
    return true;
  }

  // Your windows, as the watcher last saw them: she picks one and sits on its edge.
  async wander(when = 0) {
    this.lastWander = when;
    if (typeof this.host?.windows !== 'function') return null;
    let windows = null;
    try {
      windows = await this.host.windows();
    } catch {
      return null;
    }
    const list = Array.isArray(windows) ? windows : windows?.list;
    const seat = seatBetween({ windows: list || [], view: this.view(), size: this.sprite() });
    if (!seat) return null;
    this.seat = seat;
    this.moveTo(seat, when, 'wander');
    return seat;
  }
}
