'use strict';

// One gate in front of every reaction a local game sends to her overlay. A game window is a page
// of its own: without this, a bug (or a fast click) in one window could fill her bubble. Three
// rules, all decided in Main so no window can argue with them:
//
//   - the switch (`gameReactions`) silences every reaction, everywhere;
//   - two reactions of the same game are at least MIN_INTERVAL_MS apart;
//   - one game window session sends at most MAX_PER_SESSION of them.
//
// The end of a game is exempt from the interval, not from the session bound: the line that says
// you won, lost or drew arrives even when it comes a second after the last one, and a game that
// ended is the one line worth not swallowing.

const MIN_INTERVAL_MS = 20 * 1000;
const MAX_PER_SESSION = 30;

// The reactions that end a game (or a match) rather than describe a move inside it.
const TERMINAL = new Set(['user-win', 'capri-win', 'draw', 'game-over', 'win', 'match-win', 'match-loss']);

const isTerminal = (reaction) => TERMINAL.has(String(reaction || ''));

function createReactionGate({
  enabled = () => true,
  now = () => Date.now(),
  minIntervalMs = MIN_INTERVAL_MS,
  maxPerSession = MAX_PER_SESSION,
} = {}) {
  const sessions = new Map();

  function session(game) {
    const key = String(game || '');
    let current = sessions.get(key);
    if (!current) {
      current = { count: 0, lastAt: Number.NEGATIVE_INFINITY };
      sessions.set(key, current);
    }
    return current;
  }

  // 'ok', 'quiet' (the switch is off), 'too-soon' or 'session-limit'. Callers only forward on 'ok'.
  function allow(game, reaction) {
    if (enabled() !== true) return { ok: false, reason: 'quiet' };
    const current = session(game);
    if (current.count >= maxPerSession) return { ok: false, reason: 'session-limit' };
    const at = Number(now());
    if (!isTerminal(reaction) && at - current.lastAt < minIntervalMs) return { ok: false, reason: 'too-soon' };
    current.count += 1;
    current.lastAt = at;
    return { ok: true, reason: '' };
  }

  // A new game (a window opened again, a board reset) starts its own session count.
  function reset(game) {
    if (game === undefined) sessions.clear();
    else sessions.delete(String(game || ''));
    return true;
  }

  function status(game) {
    const current = sessions.get(String(game || ''));
    return current ? { count: current.count, lastAt: current.lastAt } : { count: 0, lastAt: 0 };
  }

  return { allow, reset, status };
}

module.exports = { createReactionGate, isTerminal, MIN_INTERVAL_MS, MAX_PER_SESSION, TERMINAL };
