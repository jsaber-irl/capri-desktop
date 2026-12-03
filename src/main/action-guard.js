'use strict';

const fs = require('node:fs');
const path = require('node:path');

// What each profile allows. "locked" refuses every click, "cautious" is what a
// fresh install gets, the others are opt-in. One hour is a rolling window;
// "unlimited" is the explicit opt-out of the hourly cap (the journal and the
// global stop still apply).
const PROFILES = Object.freeze({
  locked: Object.freeze({ actionsPerHour: 0 }),
  cautious: Object.freeze({ actionsPerHour: 20 }),
  normal: Object.freeze({ actionsPerHour: 60 }),
  autonomous: Object.freeze({ actionsPerHour: 200 }),
  unlimited: Object.freeze({ actionsPerHour: Infinity }),
});
const DEFAULT_PROFILE = 'cautious';
const MAX_JOURNAL = 500;
const MAX_TEXT = 120;
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
// No stretch of allowed actions lasts forever: after this long, the user must explicitly
// resume. 0 (or a non-finite value) means no maximum, which is what "unlimited" users expect
// from this one timer.
const DEFAULT_SESSION_MINUTES = 60;
const MAX_SESSION_MINUTES = 24 * 60;
const MAX_UNDO = 20;
const UNDO_TTL = 5 * 60 * 1000;
const OUTCOMES = new Set(['executed', 'refused', 'failed', 'cancelled']);
const KINDS = new Set(['click', 'type', 'window', 'system', 'app', 'file', 'undo']);
const MAX_EXCLUSIONS = 32;

function cleanText(value, max = MAX_TEXT) {
  // Control characters would break a one-line log; keep the entry short and
  // never let a renderer decide how much it writes.
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function cleanKind(value) {
  const kind = cleanText(value, 20).toLowerCase();
  return KINDS.has(kind) ? kind : 'unknown';
}

// Why a guarded action was refused, in the user's words: stopped, locked, the hourly limit and
// an excluded screen area are different problems and must not read as the same message. The
// sentences live in refusals.js so the window mover and the PC adapters say the same thing.
const { refusal } = require('./refusals');

function refusalMessage(reason) {
  return refusal(reason, 'fr');
}

// Minutes until actions must be resumed: a positive, bounded number, or 0 for no maximum.
function cleanSessionMinutes(value) {
  const minutes = Math.floor(Number(value));
  return Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, MAX_SESSION_MINUTES) : 0;
}

// A screen rectangle in display coordinates (the same space as click points):
// a malformed entry is ignored rather than turning into a click-through zone.
function cleanRect(value) {
  const x = Number(value?.x);
  const y = Number(value?.y);
  const width = Number(value?.width);
  const height = Number(value?.height);
  return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0
    ? { x, y, width, height }
    : null;
}

function normalizeEntry(entry, now) {
  return {
    at: Number.isFinite(entry?.at) ? entry.at : now,
    kind: cleanKind(entry?.kind),
    origin: cleanText(entry?.origin, 40),
    target: cleanText(entry?.target),
    outcome: OUTCOMES.has(entry?.outcome) ? entry.outcome : 'failed',
    reason: cleanText(entry?.reason, 40),
  };
}

// The journal says what Capri did, never what was typed or read: callers pass a
// short target label ("bouton Enregistrer"), not page text, arguments or paths.
function createActionGuard({
  userData, profile = DEFAULT_PROFILE, clock = () => Date.now(), fsx = fs, onStop = () => {},
  exclusions = [], sessionMinutes = DEFAULT_SESSION_MINUTES,
} = {}) {
  if (!userData) throw new Error('A user-data directory is required.');
  const file = path.join(userData, 'action-journal.json');
  let currentProfile = Object.hasOwn(PROFILES, profile) ? profile : DEFAULT_PROFILE;
  let stoppedAt = 0;
  let journal = null; // read once, then kept in memory
  let undos = []; // in memory only: an inverse is a function, not something to reload
  let undoSeq = 0;
  let zones = []; // screen rectangles no click may land in
  let sessionLimit = cleanSessionMinutes(sessionMinutes);
  let sessionStartedAt = clock(); // when the current allowed stretch began

  function readJournal() {
    if (journal) return journal;
    try {
      const value = JSON.parse(fsx.readFileSync(file, 'utf8'));
      // Only entries with a date and a known outcome are kept: an older or
      // hand-edited file cannot make the guard count something it never did.
      journal = Array.isArray(value)
        ? value.filter((entry) => Number.isFinite(entry?.at) && OUTCOMES.has(entry?.outcome)).map((entry) => normalizeEntry(entry, 0))
        : [];
    } catch {
      journal = [];
    }
    return journal;
  }

  function persist() {
    try {
      fsx.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fsx.writeFileSync(tmp, JSON.stringify(journal, null, 2), { mode: 0o600 });
      fsx.renameSync(tmp, file);
    } catch {
      // The journal is diagnostic: a full disk must not stop a confirmed click.
    }
  }

  function limits() {
    return { ...PROFILES[currentProfile] };
  }

  // A new stretch starts whenever the user does something deliberate: resume, or changing the
  // profile. Starting Capri counts as one too, so an enabled guard always has a live session.
  function restartSession() {
    sessionStartedAt = clock();
    return sessionStartedAt;
  }

  function sessionExpired() {
    return sessionLimit > 0 && clock() - sessionStartedAt >= sessionLimit * MINUTE;
  }

  function sessionStatus() {
    const expiresAt = sessionLimit > 0 ? sessionStartedAt + sessionLimit * MINUTE : 0;
    return {
      minutes: sessionLimit,
      startedAt: sessionStartedAt,
      expiresAt,
      remainingMs: sessionLimit > 0 ? Math.max(0, expiresAt - clock()) : null,
    };
  }

  function usedLastHour() {
    const since = clock() - HOUR;
    // An undo puts things back where they were; it does not spend the hourly budget.
    return readJournal().filter((entry) => entry.outcome === 'executed' && entry.kind !== 'undo' && entry.at >= since).length;
  }

  function excluded(point) {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return false;
    return zones.some((zone) => point.x >= zone.x && point.x < zone.x + zone.width
      && point.y >= zone.y && point.y < zone.y + zone.height);
  }

  // `point` enables the exclusion zones; callers that pass none keep exactly the
  // old behaviour.
  function authorize({ point = null } = {}) {
    const rules = limits();
    const used = usedLastHour();
    if (stoppedAt) return { ok: false, reason: 'stopped', limits: rules, used };
    if (rules.actionsPerHour <= 0) return { ok: false, reason: 'locked', limits: rules, used: 0 };
    if (sessionExpired()) return { ok: false, reason: 'session-expired', limits: rules, used };
    if (excluded(point)) return { ok: false, reason: 'excluded', limits: rules, used };
    if (used >= rules.actionsPerHour) return { ok: false, reason: 'rate-limited', limits: rules, used };
    return { ok: true, reason: '', limits: rules, used };
  }

  function record(entry) {
    const normalized = normalizeEntry(entry, clock());
    const all = readJournal();
    all.push(normalized);
    if (all.length > MAX_JOURNAL) all.splice(0, all.length - MAX_JOURNAL);
    persist();
    return normalized;
  }

  function pruneUndo() {
    const since = clock() - UNDO_TTL;
    undos = undos.filter((entry) => entry.at >= since);
  }

  // Registers how to put a finished, reversible action back. The inverse is never
  // persisted or exposed over IPC: only the guard can run it, on the user's request.
  function rememberUndo({ label, undo } = {}) {
    if (typeof undo !== 'function') return null;
    undoSeq += 1;
    const entry = { id: `u${undoSeq}`, label: cleanText(label, 60), undo, at: clock() };
    undos.push(entry);
    if (undos.length > MAX_UNDO) undos.splice(0, undos.length - MAX_UNDO);
    return { id: entry.id, label: entry.label };
  }

  function undoable() {
    pruneUndo();
    return undos.map(({ id, label }) => ({ id, label }));
  }

  // Undo stays available while actions are stopped and in the locked profile: it
  // restores an earlier state instead of changing anything new.
  async function undoLast() {
    pruneUndo();
    const entry = undos.pop();
    if (!entry) return { ok: false, reason: 'nothing-to-undo' };
    try {
      const result = await entry.undo();
      const ok = result !== null && result !== false;
      record({ kind: 'undo', origin: 'user', target: entry.label, outcome: ok ? 'executed' : 'failed', reason: ok ? '' : 'undo-failed' });
      return ok ? { ok: true, label: entry.label } : { ok: false, label: entry.label, reason: 'undo-failed' };
    } catch {
      record({ kind: 'undo', origin: 'user', target: entry.label, outcome: 'failed', reason: 'undo-failed' });
      return { ok: false, label: entry.label, reason: 'undo-failed' };
    }
  }

  function stop() {
    stoppedAt = clock();
    try { onStop(); } catch {}
    return status();
  }

  // `exclusions` and `sessionMinutes` are independent: a configuration change of the timer
  // starts a fresh stretch, because the user asked for one right now.
  function configure({ exclusions: nextZones = zones, sessionMinutes: nextSession = sessionLimit } = {}) {
    zones = (Array.isArray(nextZones) ? nextZones : []).map(cleanRect).filter(Boolean).slice(0, MAX_EXCLUSIONS);
    const minutes = cleanSessionMinutes(nextSession);
    if (minutes !== sessionLimit) {
      sessionLimit = minutes;
      restartSession();
    }
    return status();
  }

  configure({ exclusions });

  function status() {
    return {
      profile: currentProfile,
      limits: limits(),
      stopped: stoppedAt !== 0,
      stoppedAt,
      usedLastHour: usedLastHour(),
      undoable: undoable().length,
      exclusions: zones.length,
      session: sessionStatus(),
    };
  }

  function entries({ limit = 20 } = {}) {
    const count = Math.max(1, Math.min(MAX_JOURNAL, Number(limit) || 20));
    return readJournal().slice(-count).reverse();
  }

  function clearJournal() {
    journal = [];
    persist();
    return { ok: true };
  }

  function setProfile(name) {
    if (!Object.hasOwn(PROFILES, name)) throw new Error('Unknown action profile.');
    currentProfile = name;
    restartSession(); // choosing a profile is the user's explicit "go ahead"
    return status();
  }

  return {
    authorize,
    record,
    stop,
    resume: () => { stoppedAt = 0; restartSession(); return status(); },
    stopped: () => stoppedAt !== 0,
    status,
    rememberUndo,
    undoable,
    undoLast,
    entries,
    clearJournal,
    configure,
    setProfile,
  };
}

module.exports = { createActionGuard, PROFILES, DEFAULT_PROFILE, DEFAULT_SESSION_MINUTES, refusalMessage };
