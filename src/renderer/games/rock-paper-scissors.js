'use strict';
(function (root) {
  // Three moves, one rule each, and a match that ends at three points: the whole game rule
  // stays here so the window only draws what a round returned.
  const MOVES = Object.freeze(['rock', 'paper', 'scissors']);
  const BEATS = Object.freeze({ rock: 'scissors', paper: 'rock', scissors: 'paper' });
  const TARGET = 3;

  const valid = (move) => MOVES.includes(move);
  // Who takes the point: the move that beats the other one, or nobody on the same move.
  const verdict = (user, capri) => (user === capri ? 'draw' : BEATS[user] === capri ? 'user' : 'capri');

  function fresh() {
    return { score: { user: 0, capri: 0, draws: 0 }, streak: { owner: null, count: 0 }, last: null, over: null };
  }

  // Capri answers at random: a fixed pattern would be a trick, not an opponent. `random` is
  // injectable so a test can make her answer exactly.
  function play(state, move, random = Math.random) {
    const refused = { state, outcome: null, capri: null, last: null, streak: 0, over: state.over };
    if (state.over || !valid(move)) return refused;
    const roll = Number(random());
    const pick = Math.min(MOVES.length - 1, Math.max(0, Math.floor((Number.isFinite(roll) ? roll : 0) * MOVES.length)));
    const capri = MOVES[pick];
    const outcome = verdict(move, capri);
    const score = { ...state.score };
    if (outcome === 'user') score.user += 1;
    else if (outcome === 'capri') score.capri += 1;
    else score.draws += 1;
    // Only the same player scoring twice in a row keeps the streak going; a draw breaks it.
    const streak = outcome === 'draw'
      ? { owner: null, count: 0 }
      : state.streak.owner === outcome ? { owner: outcome, count: state.streak.count + 1 } : { owner: outcome, count: 1 };
    const over = score.user >= TARGET ? 'user' : score.capri >= TARGET ? 'capri' : null;
    return {
      state: { score, streak, last: { user: move, capri, outcome }, over },
      outcome,
      capri,
      last: { user: move, capri, outcome },
      streak: streak.count,
      over,
    };
  }

  const api = { MOVES, BEATS, TARGET, valid, verdict, fresh, play };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RockPaperScissors = api;
})(typeof window !== 'undefined' ? window : globalThis);
