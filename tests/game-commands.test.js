'use strict';

// What each local game answers to: the built-in phrases in her three languages, the ones you added,
// and the way one sentence is read against them. Nothing here opens a window or plays a move.
//   node --test tests/game-commands.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const commands = require('../src/renderer/games/commands');

const {
  GAME_IDS, ACTIONS, LANGS, MAX_PHRASES, MAX_PHRASE, MOVE_RANGES, DEFAULT_COMMANDS,
  normalizeGameCommands, defaultsFor, parseGameCommand, commandsFor, moveSupported,
} = commands;

test('every local game starts, restarts and stops in the three languages she speaks', () => {
  for (const game of GAME_IDS) {
    for (const action of ['start', 'reset', 'stop']) {
      for (const lang of LANGS) {
        const phrases = defaultsFor(game, action, lang);
        assert.ok(phrases.length >= 1, `${game}/${action}/${lang} has a phrase`);
        assert.ok(phrases.every((phrase) => typeof phrase === 'string' && phrase.length > 0));
      }
    }
  }
  // only the two boards whose moves are asked in chat have move phrases
  assert.deepEqual(Object.keys(MOVE_RANGES), ['tic-tac-toe', 'connect-four']);
  assert.ok(moveSupported('connect-four'));
  assert.equal(moveSupported('chess'), false);
  for (const game of GAME_IDS) {
    for (const action of ACTIONS) {
      const entry = DEFAULT_COMMANDS[game][action];
      for (const lang of LANGS) assert.ok(Array.isArray(entry?.[lang]), `${game}/${action}/${lang}`);
    }
  }
  // a copy, never the frozen table itself
  const copy = defaultsFor('chess', 'start', 'fr');
  copy.push('mine');
  assert.equal(defaultsFor('chess', 'start', 'fr').includes('mine'), false);
});

test('a phrase starts, restarts or stops the game it names, in any of her languages', () => {
  assert.deepEqual(parseGameCommand({}, 'morpion', 'fr'), { game: 'tic-tac-toe', action: 'start', number: null, inRange: true });
  assert.deepEqual(parseGameCommand({}, 'Capri, joue au morpion.', 'fr'), { game: 'tic-tac-toe', action: 'start', number: null, inRange: true });
  assert.equal(parseGameCommand({}, 'play chess', 'en').game, 'chess');
  assert.equal(parseGameCommand({}, 'шахматы', 'ru').game, 'chess');
  assert.equal(parseGameCommand({}, 'column one is not a thing', 'en'), null);
  // the language of the interface comes first, but the other two are still understood
  assert.equal(parseGameCommand({}, 'puissance quatre', 'ru').game, 'connect-four');
  assert.equal(parseGameCommand({}, 'abandonne les échecs', 'fr').action, 'stop');
  assert.equal(parseGameCommand({}, 'restart connect four', 'fr').action, 'reset');
  assert.equal(parseGameCommand({}, 'nouvelle partie de morpion', 'en').action, 'reset');
  assert.equal(parseGameCommand({}, '2048', 'fr').game, '2048');
});

test('a move takes its number as a digit or as a word, and an off-board number is reported', () => {
  assert.deepEqual(parseGameCommand({}, 'case 5', 'fr'), { game: 'tic-tac-toe', action: 'move', number: 5, inRange: true });
  assert.deepEqual(parseGameCommand({}, 'case cinq', 'fr'), { game: 'tic-tac-toe', action: 'move', number: 5, inRange: true });
  assert.equal(parseGameCommand({}, 'клетка 7', 'ru').number, 7);
  assert.deepEqual(parseGameCommand({}, 'column 3', 'en'), { game: 'connect-four', action: 'move', number: 3, inRange: true });
  assert.equal(parseGameCommand({}, 'colonne quatre', 'fr').number, 4);
  // 8 is a board cell but not a Connect Four column
  assert.deepEqual(parseGameCommand({}, 'colonne 8', 'fr'), { game: 'connect-four', action: 'move', number: 8, inRange: false });
  // a two-digit column is not column 1, and not a command at all
  assert.equal(parseGameCommand({}, 'colonne 10', 'fr'), null);
  assert.equal(parseGameCommand({}, 'case', 'fr'), null);
});

test('the phrases you added are read first and complete the built-in ones', () => {
  const mine = normalizeGameCommands({
    'tic-tac-toe': { move: ['croix en {n}'], reset: ['remets le plateau'] },
    chess: { stop: ['je laisse tomber'] },
  });
  assert.deepEqual(mine, {
    'tic-tac-toe': { move: ['croix en {n}'], reset: ['remets le plateau'] },
    chess: { stop: ['je laisse tomber'] },
  });
  assert.deepEqual(parseGameCommand(mine, 'croix en 4', 'fr'), { game: 'tic-tac-toe', action: 'move', number: 4, inRange: true });
  assert.equal(parseGameCommand(mine, 'remets le plateau', 'fr').action, 'reset');
  assert.equal(parseGameCommand(mine, 'je laisse tomber', 'en').game, 'chess');
  // the defaults still answer when you only added a few phrases
  assert.equal(parseGameCommand(mine, 'morpion', 'fr').action, 'start');
  // and what the settings window reads back is only what you added
  assert.deepEqual(commandsFor(mine, 'tic-tac-toe'), { start: [], move: ['croix en {n}'], reset: ['remets le plateau'], stop: [] });
});

test('a phrase is a phrase, never a pattern', () => {
  const mine = normalizeGameCommands({ chess: { stop: ['stop.*now'] } });
  assert.equal(parseGameCommand(mine, 'stopXYZnow', 'en'), null, 'the dot and the star are characters');
  assert.equal(parseGameCommand(mine, 'stop now', 'en').action, 'stop');
  // punctuation alone is not a phrase, and neither is an empty one
  const cleaned = normalizeGameCommands({ chess: { stop: ['***', '   ', ''] } });
  assert.deepEqual(cleaned, {});
  assert.equal(parseGameCommand(normalizeGameCommands({ chess: { stop: ['((('] } }), '(((', 'fr'), null);
});

test('the saved profiles keep only what she knows, bounded and deduplicated', () => {
  const many = Array.from({ length: 12 }, (_, index) => `phrase ${index}`);
  const value = {
    'tic-tac-toe': {
      start: many,
      move: ['case {n}', 'Case {n}', 'x'.repeat(200), 42, null],
      cheat: ['do something'],
    },
    doom: { start: ['shoot'] },
    '2048': 'not an object',
    chess: { stop: ['abandonne', 'abandonne'] },
  };
  const cleaned = normalizeGameCommands(value);
  assert.deepEqual(Object.keys(cleaned), ['tic-tac-toe', 'chess']);
  assert.equal(cleaned['tic-tac-toe'].start.length, MAX_PHRASES);
  assert.deepEqual(cleaned['tic-tac-toe'].move.slice(0, 2), ['case {n}', 'x'.repeat(MAX_PHRASE)]);
  assert.equal(cleaned['tic-tac-toe'].move.length, 2, 'the same phrase in another case is the same phrase');
  assert.equal(Object.hasOwn(cleaned['tic-tac-toe'], 'cheat'), false);
  assert.deepEqual(cleaned.chess.stop, ['abandonne']);
  // anything unusable is not a profile at all
  for (const bad of [null, undefined, 'text', 42, [], ['a']]) assert.deepEqual(normalizeGameCommands(bad), {});
});

test('an ordinary sentence about a game is left to her model', () => {
  // A command is the whole message: a phrase inside a longer sentence is a sentence.
  assert.equal(parseGameCommand({}, 'joue au morpion tous les jours avec moi', 'fr'), null);
  assert.equal(parseGameCommand({}, 'Joue en colonne 4.', 'fr'), null);
  assert.equal(parseGameCommand({}, 'explique-moi les règles des échecs', 'fr'), null);
  assert.equal(parseGameCommand({}, 'mon morpion me gratte', 'fr'), null);
  assert.equal(parseGameCommand({}, '', 'fr'), null);
});
