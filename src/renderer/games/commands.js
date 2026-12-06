'use strict';
// What you can say to play. One list of phrases per game and per action — start a game, play a
// move, start over, stop — and the reading of a sentence against those lists. The built-in phrases
// are each game's defaults in the three languages she speaks; the phrases you add in her menu
// (config `gameCommands`) are tried first, so your wording always wins over hers.
//
// Nothing here runs a game or opens a window: it turns one sentence into one intent. A phrase is
// matched as a whole message and its characters are escaped, so a phrase containing ".*" is a
// phrase, never a pattern.
(function (root) {
  const LANGS = Object.freeze(['fr', 'en', 'ru']);
  const GAME_IDS = Object.freeze(['tic-tac-toe', 'connect-four', 'rock-paper-scissors', '2048', 'pong', 'chess']);
  const ACTIONS = Object.freeze(['start', 'move', 'reset', 'stop']);
  const MAX_PHRASES = 8;   // per game and per action
  const MAX_PHRASE = 60;   // characters, after the spaces are collapsed
  const SLOT = '{n}';      // where a move takes its number
  // The two games whose moves are asked in chat, and the numbers they accept. The others have no
  // move command: their board is played in their own window.
  const MOVE_RANGES = Object.freeze({
    'tic-tac-toe': Object.freeze({ min: 1, max: 9 }),
    'connect-four': Object.freeze({ min: 1, max: 7 }),
  });

  const DEFAULT_COMMANDS = Object.freeze({
    'tic-tac-toe': Object.freeze({
      start: Object.freeze({
        fr: Object.freeze(['morpion', 'joue au morpion', 'jouer au morpion', 'une partie de morpion']),
        en: Object.freeze(['tic tac toe', 'play tic tac toe', 'a game of tic tac toe']),
        ru: Object.freeze(['крестики нолики', 'сыграем в крестики нолики', 'играем в крестики нолики']),
      }),
      move: Object.freeze({
        fr: Object.freeze(['case {n}', 'la case {n}']),
        en: Object.freeze(['square {n}', 'cell {n}']),
        ru: Object.freeze(['клетка {n}', 'клетку {n}']),
      }),
      reset: Object.freeze({
        fr: Object.freeze(['recommence le morpion', 'nouvelle partie de morpion']),
        en: Object.freeze(['restart tic tac toe', 'new tic tac toe game']),
        ru: Object.freeze(['заново крестики нолики', 'новая игра в крестики нолики']),
      }),
      stop: Object.freeze({
        fr: Object.freeze(['arrête le morpion', 'abandonne le morpion']),
        en: Object.freeze(['stop tic tac toe', 'quit tic tac toe']),
        ru: Object.freeze(['хватит крестики нолики', 'закончим крестики нолики']),
      }),
    }),
    'connect-four': Object.freeze({
      start: Object.freeze({
        fr: Object.freeze(['puissance 4', 'puissance quatre', 'joue à puissance 4', 'une partie de puissance 4']),
        en: Object.freeze(['connect four', 'connect 4', 'play connect four']),
        ru: Object.freeze(['четыре в ряд', 'сыграем в четыре в ряд', 'играем в четыре в ряд']),
      }),
      move: Object.freeze({
        fr: Object.freeze(['colonne {n}', 'la colonne {n}']),
        en: Object.freeze(['column {n}']),
        ru: Object.freeze(['столбец {n}', 'колонка {n}']),
      }),
      reset: Object.freeze({
        fr: Object.freeze(['recommence la grille', 'nouvelle grille', 'recommence puissance 4']),
        en: Object.freeze(['restart connect four', 'new grid']),
        ru: Object.freeze(['заново четыре в ряд', 'новая сетка']),
      }),
      stop: Object.freeze({
        fr: Object.freeze(['arrête la grille', 'abandonne puissance 4']),
        en: Object.freeze(['stop connect four', 'quit connect four']),
        ru: Object.freeze(['хватит четыре в ряд']),
      }),
    }),
    'rock-paper-scissors': Object.freeze({
      start: Object.freeze({
        fr: Object.freeze(['chifoumi', 'pierre feuille ciseaux', 'joue au chifoumi', 'une partie de chifoumi']),
        en: Object.freeze(['rock paper scissors', 'play rock paper scissors']),
        ru: Object.freeze(['камень ножницы бумага', 'сыграем в камень ножницы бумага']),
      }),
      move: Object.freeze({ fr: Object.freeze([]), en: Object.freeze([]), ru: Object.freeze([]) }),
      reset: Object.freeze({
        fr: Object.freeze(['recommence le chifoumi', 'nouveau match de chifoumi']),
        en: Object.freeze(['restart rock paper scissors', 'new rock paper scissors match']),
        ru: Object.freeze(['заново камень ножницы бумага']),
      }),
      stop: Object.freeze({
        fr: Object.freeze(['arrête le chifoumi', 'abandonne le chifoumi']),
        en: Object.freeze(['stop rock paper scissors', 'quit rock paper scissors']),
        ru: Object.freeze(['хватит камень ножницы бумага']),
      }),
    }),
    '2048': Object.freeze({
      start: Object.freeze({
        fr: Object.freeze(['2048', 'joue à 2048', 'jouer à 2048']),
        en: Object.freeze(['2048', 'play 2048']),
        ru: Object.freeze(['2048', 'сыграем в 2048']),
      }),
      move: Object.freeze({ fr: Object.freeze([]), en: Object.freeze([]), ru: Object.freeze([]) }),
      reset: Object.freeze({
        fr: Object.freeze(['recommence 2048', 'nouvelle partie de 2048']),
        en: Object.freeze(['restart 2048', 'new 2048 game']),
        ru: Object.freeze(['заново 2048', 'новая игра 2048']),
      }),
      stop: Object.freeze({
        fr: Object.freeze(['arrête 2048', 'quitte 2048']),
        en: Object.freeze(['stop 2048', 'quit 2048']),
        ru: Object.freeze(['хватит 2048']),
      }),
    }),
    pong: Object.freeze({
      start: Object.freeze({
        fr: Object.freeze(['pong', 'joue au pong', 'une partie de pong']),
        en: Object.freeze(['pong', 'play pong', 'a game of pong']),
        ru: Object.freeze(['понг', 'сыграем в понг', 'играем в понг']),
      }),
      move: Object.freeze({ fr: Object.freeze([]), en: Object.freeze([]), ru: Object.freeze([]) }),
      reset: Object.freeze({
        fr: Object.freeze(['recommence le pong', 'nouvelle partie de pong']),
        en: Object.freeze(['restart pong', 'new pong game']),
        ru: Object.freeze(['заново понг', 'новая игра в понг']),
      }),
      stop: Object.freeze({
        fr: Object.freeze(['arrête le pong', 'quitte le pong']),
        en: Object.freeze(['stop pong', 'quit pong']),
        ru: Object.freeze(['хватит понг', 'закончим понг']),
      }),
    }),
    chess: Object.freeze({
      start: Object.freeze({
        fr: Object.freeze(['échecs', 'joue aux échecs', 'jouer aux échecs', 'une partie d échecs']),
        en: Object.freeze(['chess', 'play chess', 'a game of chess']),
        ru: Object.freeze(['шахматы', 'сыграем в шахматы', 'играем в шахматы']),
      }),
      move: Object.freeze({ fr: Object.freeze([]), en: Object.freeze([]), ru: Object.freeze([]) }),
      reset: Object.freeze({
        fr: Object.freeze(['nouvelle partie d échecs', 'recommence les échecs']),
        en: Object.freeze(['new chess game', 'restart chess']),
        ru: Object.freeze(['новая партия в шахматы', 'заново шахматы']),
      }),
      stop: Object.freeze({
        fr: Object.freeze(['abandonne les échecs', 'j abandonne aux échecs']),
        en: Object.freeze(['resign', 'i resign', 'stop chess']),
        ru: Object.freeze(['сдаюсь', 'хватит шахматы']),
      }),
    }),
  });

  // The numbers a move accepts, written as words as well as digits: "case cinq" is a move too.
  const NUMBER_WORDS = Object.freeze({
    un: 1, une: 1, one: 1, один: 1, одну: 1,
    deux: 2, two: 2, два: 2, две: 2,
    trois: 3, three: 3, три: 3,
    quatre: 4, four: 4, четыре: 4,
    cinq: 5, five: 5, пять: 5,
    six: 6, шесть: 6,
    sept: 7, seven: 7, семь: 7,
    huit: 8, eight: 8, восемь: 8,
    neuf: 9, nine: 9, девять: 9,
  });
  // One digit at most: every board numbered here is smaller than ten, and "colonne 10" is not
  // column 1 (the older chat reading already refused a two-digit column).
  const NUMBER_PATTERN = ['\\d', ...Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length)].join('|');

  // Accents, case, apostrophes and punctuation are what a keyboard and a voice disagree about; the
  // lists are written the way she says them and compared the way you type them.
  const normalize = (value) => String(value ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[’']/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');

  // "Capri, joue au morpion" is the same request as "joue au morpion".
  const stripAddress = (value) => String(value ?? '').replace(/^\s*(?:(?:hey|capri)[\s,]+)+/iu, '');

  const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function cleanPhrase(value) {
    if (typeof value !== 'string') return '';
    const phrase = value
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_PHRASE);
    return /[\p{L}\p{N}]/u.test(phrase) ? phrase : '';
  }

  // Only the games and actions she knows, bounded, deduplicated, and never a value the caller chose
  // the type of. Anything else is dropped instead of failing the whole save.
  function normalizeGameCommands(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out = {};
    for (const game of GAME_IDS) {
      const source = value[game];
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
      const actions = {};
      for (const action of ACTIONS) {
        const list = source[action];
        if (!Array.isArray(list)) continue;
        const phrases = [];
        for (const entry of list) {
          const phrase = cleanPhrase(entry);
          if (!phrase) continue;
          const key = normalize(phrase);
          if (!key || phrases.some((kept) => normalize(kept) === key)) continue;
          phrases.push(phrase);
          if (phrases.length >= MAX_PHRASES) break;
        }
        if (phrases.length) actions[action] = phrases;
      }
      if (Object.keys(actions).length) out[game] = actions;
    }
    return out;
  }

  const moveSupported = (game) => Object.hasOwn(MOVE_RANGES, String(game || ''));

  // The built-in phrases of one game and action, in one language.
  function defaultsFor(game, action, lang = 'fr') {
    const entry = DEFAULT_COMMANDS[game]?.[action];
    if (!entry) return [];
    const language = LANGS.includes(String(lang)) ? String(lang) : 'fr';
    return Array.isArray(entry[language]) ? [...entry[language]] : [];
  }

  // What you added first, then the defaults — the defaults of her language first, then the other
  // two, so a French interface still understands "column 3".
  function phrasesFor(gameCommands, game, action, lang = 'fr') {
    const custom = gameCommands?.[game]?.[action];
    const language = LANGS.includes(String(lang)) ? String(lang) : 'fr';
    const builtins = [language, ...LANGS.filter((code) => code !== language)]
      .flatMap((code) => defaultsFor(game, action, code));
    return [...(Array.isArray(custom) ? custom : []), ...builtins];
  }

  // One phrase against one sentence: a literal comparison everywhere except the number slot, which
  // takes digits or the word for a number.
  function matchPhrase(phrase, text) {
    const source = String(phrase || '');
    if (!source) return null;
    const parts = source.split(SLOT).map((part) => normalize(part));
    if (parts.length > 1) {
      // Her phrases are written with a space before the slot ("case {n}"); what you type is
      // normalised on its own, so the space around the number is optional. "colonne3" too.
      const pattern = `^${parts.map(escapeRegExp).join(`\\s*(${NUMBER_PATTERN})`)}$`;
      const found = new RegExp(pattern, 'u').exec(text);
      if (!found) return null;
      const raw = String(found[1] || '');
      const number = /^\d$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
      return Number.isInteger(number) ? { number } : null;
    }
    return parts[0] && parts[0] === text ? { number: null } : null;
  }

  // What one sentence asks, as an intent: { game, action, number, inRange }. `inRange` is false for
  // a move outside the board (case 12); the caller says so in its own words.
  function parseGameCommand(gameCommands, text, lang = 'fr') {
    const normalized = normalize(stripAddress(text));
    if (!normalized) return null;
    for (const game of GAME_IDS) {
      for (const action of ACTIONS) {
        for (const phrase of phrasesFor(gameCommands, game, action, lang)) {
          const found = matchPhrase(phrase, normalized);
          if (!found) continue;
          if (action === 'move') {
            const range = MOVE_RANGES[game];
            if (!range || !Number.isInteger(found.number)) continue;
            return { game, action, number: found.number, inRange: found.number >= range.min && found.number <= range.max };
          }
          return { game, action, number: null, inRange: true };
        }
      }
    }
    return null;
  }

  // What the settings window shows: the phrases you added, by action (the defaults are shown beside
  // them, and are never deleted by clearing a field).
  function commandsFor(gameCommands, game) {
    const source = gameCommands?.[game] || {};
    const out = {};
    for (const action of ACTIONS) {
      out[action] = Array.isArray(source[action]) ? [...source[action]] : [];
    }
    return out;
  }

  const api = {
    LANGS, GAME_IDS, ACTIONS, MAX_PHRASES, MAX_PHRASE, SLOT, NUMBER_WORDS, MOVE_RANGES,
    DEFAULT_COMMANDS, normalize, cleanPhrase, normalizeGameCommands, defaultsFor, phrasesFor,
    matchPhrase, parseGameCommand, commandsFor, moveSupported,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GameCommands = api;
})(typeof window !== 'undefined' ? window : globalThis);
