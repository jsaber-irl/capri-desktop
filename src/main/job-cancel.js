'use strict';

// A cancellation token for the jobs that run in several steps: cleaning temporary files, emptying
// the recycle bin, installing every update, looking for duplicates, opening a saved setup, game
// mode. The global stop (Ctrl+Alt+X) cancels the running token, so:
//
// - a step that has not begun never begins (the runner asks `shouldContinue()` first);
// - a step already running is asked to stop where it can (a winget child is killed, a walk stops);
// - a cancelled token stays cancelled: a later action starts its own token, never revives it.
//
// The token is local to one job on purpose. A module-wide flag would make a new request read as
// cancelled because an older one was.

function createCancelToken(reason = 'stopped') {
  let cancelled = false;
  let why = '';
  const listeners = new Set();
  const token = {
    get cancelled() {
      return cancelled;
    },
    get reason() {
      return why;
    },
    shouldContinue() {
      return !cancelled;
    },
    // Calls every listener once. The first cancel wins: a second one is a no-op that reports
    // `false`, so a caller can tell whether it is the one that stopped the job.
    cancel(next = reason) {
      if (cancelled) return false;
      cancelled = true;
      why = String(next || reason);
      for (const listener of [...listeners]) {
        try {
          listener(why);
        } catch {
          // a listener that throws must not keep the others from hearing the stop
        }
      }
      listeners.clear();
      return true;
    },
    // `fn` runs on cancel (kills a child process, aborts a wait). An already-cancelled token calls
    // it at once, so a runner that subscribes late still learns it has nothing to do.
    onCancel(fn) {
      if (typeof fn !== 'function') return () => {};
      if (cancelled) {
        try {
          fn(why);
        } catch {}
        return () => {};
      }
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return token;
}

// The tokens of the jobs running right now. Main owns it (system.js): one stop cancels them all.
function createJobRegistry() {
  const running = new Set();

  function begin() {
    const token = createCancelToken();
    running.add(token);
    token.onCancel(() => running.delete(token));
    return token;
  }

  function end(token) {
    if (token) running.delete(token);
    return token;
  }

  // Cancels every running job and says how many were actually stopped.
  function cancelAll(reason = 'stopped') {
    let stopped = 0;
    for (const token of [...running]) if (token.cancel(reason)) stopped += 1;
    return stopped;
  }

  return { begin, end, cancelAll, get size() { return running.size; } };
}

module.exports = { createCancelToken, createJobRegistry };
