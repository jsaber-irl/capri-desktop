'use strict';

// The page behind src/main/game-commands-window.js: one field per game and per action, holding the
// phrases you added, with the built-in ones shown underneath in a line you cannot edit. Saving
// sends the whole value once; Main keeps only what it recognises and sends back what it stored.

const api = window.capriGameCommands;
const COPY = {
  fr: {
    title: 'Commandes des jeux',
    start: 'Démarrer une partie',
    move: 'Jouer un coup',
    reset: 'Recommencer',
    stop: 'Arrêter la partie',
    place: 'Phrases séparées par des virgules. {n} est le numéro (case {n}, colonne {n}).',
    defaults: 'Par défaut :',
    noDefaults: 'aucun coup par le chat : le plateau se joue dans sa fenêtre',
    clear: 'Effacer mes phrases',
    save: 'Enregistrer',
    saved: 'Enregistré.',
    resetAll: 'Tout réinitialiser',
    reset: 'Réinitialisé.',
    close: 'Fermer',
    reactions: 'Réactions de partie',
    reactionsHint: 'Une ligne courte quand tu gagnes, perds ou enchaînes les points : au plus une toutes les 20 secondes, jamais plus de 30 par partie.',
    loading: 'Chargement…',
    failed: 'Impossible d’enregistrer : ',
    limit: (count, size) => `Au plus ${count} phrases par action et ${size} caractères par phrase.`,
  },
  en: {
    title: 'Game commands',
    start: 'Start a game',
    move: 'Play a move',
    reset: 'Start over',
    stop: 'Stop the game',
    place: 'Phrases separated by commas. {n} is the number (square {n}, column {n}).',
    defaults: 'Built in:',
    noDefaults: 'no move from chat: the board is played in its window',
    clear: 'Clear my phrases',
    save: 'Save',
    saved: 'Saved.',
    resetAll: 'Reset everything',
    reset: 'Reset.',
    close: 'Close',
    reactions: 'Game reactions',
    reactionsHint: 'One short line when you win, lose or go on a streak: at most one every 20 seconds, never more than 30 per game.',
    loading: 'Loading…',
    failed: 'Could not save: ',
    limit: (count, size) => `At most ${count} phrases per action and ${size} characters per phrase.`,
  },
  ru: {
    title: 'Команды игр',
    start: 'Начать игру',
    move: 'Сделать ход',
    reset: 'Начать заново',
    stop: 'Остановить игру',
    place: 'Фразы через запятую. {n} — номер (клетка {n}, столбец {n}).',
    defaults: 'По умолчанию:',
    noDefaults: 'хода из чата нет: поле играется в своём окне',
    clear: 'Убрать мои фразы',
    save: 'Сохранить',
    saved: 'Сохранено.',
    resetAll: 'Сбросить всё',
    reset: 'Сброшено.',
    close: 'Закрыть',
    reactions: 'Реакции на игру',
    reactionsHint: 'Одна короткая фраза, когда ты побеждаешь, проигрываешь или идёшь на серии: не чаще раза в 20 секунд и не больше 30 за партию.',
    loading: 'Загрузка…',
    failed: 'Не удалось сохранить: ',
    limit: (count, size) => `Не больше ${count} фраз на действие и ${size} символов на фразу.`,
  },
};
const GAME_NAMES = {
  'tic-tac-toe': { fr: 'Morpion', en: 'Tic-tac-toe', ru: 'Крестики-нолики' },
  'connect-four': { fr: 'Puissance 4', en: 'Connect Four', ru: 'Четыре в ряд' },
  'rock-paper-scissors': { fr: 'Pierre-feuille-ciseaux', en: 'Rock paper scissors', ru: 'Камень-ножницы-бумага' },
  '2048': { fr: '2048', en: '2048', ru: '2048' },
  chess: { fr: 'Échecs', en: 'Chess', ru: 'Шахматы' },
};
const MOVE_GAMES = new Set(['tic-tac-toe', 'connect-four']);

const statusEl = document.getElementById('status');
const gamesEl = document.getElementById('games');
const reactionsEl = document.getElementById('reactions');
let state = null;

const copy = () => COPY[state?.lang] || COPY.fr;
const nameOf = (game) => (GAME_NAMES[game]?.[state?.lang]) || GAME_NAMES[game]?.en || game;

function say(message) {
  statusEl.textContent = message;
}

// One field per action: what is typed is split on commas, trimmed, and sent as the value; Main
// bounds the count, the length and the duplicates.
function actionField(game, action) {
  const t = copy();
  const row = document.createElement('div');
  row.className = 'row';
  const label = document.createElement('label');
  label.textContent = t[action];
  const hintId = `hint-${game}-${action}`;
  label.htmlFor = `field-${game}-${action}`;
  const input = document.createElement('input');
  input.type = 'text';
  input.id = `field-${game}-${action}`;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.dataset.game = game;
  input.dataset.action = action;
  const custom = state.commands?.[game]?.[action];
  input.value = Array.isArray(custom) ? custom.join(', ') : '';
  input.setAttribute('aria-describedby', hintId);
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.id = hintId;
  const builtins = state.defaults?.[game]?.[action] || [];
  hint.textContent = builtins.length
    ? `${t.defaults} ${builtins.join(' · ')}`
    : `${t.defaults} ${t.noDefaults}`;
  row.append(label, input, hint);
  return row;
}

function gameCard(game) {
  const t = copy();
  const card = document.createElement('section');
  card.className = 'card';
  const heading = document.createElement('div');
  heading.className = 'card-head';
  const title = document.createElement('h2');
  title.textContent = nameOf(game);
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'quiet small';
  clear.textContent = t.clear;
  clear.addEventListener('click', async () => {
    const next = await api.reset(game);
    apply(next, t.reset);
  });
  heading.append(title, clear);
  card.append(heading);
  for (const action of state.actions) {
    if (action === 'move' && !MOVE_GAMES.has(game)) continue; // no move from chat: said in the hint
    card.append(actionField(game, action));
  }
  return card;
}

function draft() {
  const commands = {};
  for (const input of gamesEl.querySelectorAll('input[data-game]')) {
    const { game, action } = input.dataset;
    const phrases = input.value.split(',').map((value) => value.trim()).filter(Boolean);
    if (!phrases.length) continue;
    commands[game] = commands[game] || {};
    commands[game][action] = phrases;
  }
  return commands;
}

function apply(next, message = '') {
  if (!next?.ok) {
    say(`${copy().failed}${next?.error || ''}`);
    return;
  }
  state = next;
  document.documentElement.lang = state.lang;
  document.getElementById('reactions-label').textContent = copy().reactions;
  document.getElementById('reactions-hint').textContent = copy().reactionsHint;
  reactionsEl.checked = state.reactions === true;
  document.getElementById('save').textContent = copy().save;
  document.getElementById('reset-all').textContent = copy().resetAll;
  document.getElementById('close').textContent = copy().close;
  gamesEl.replaceChildren(...state.games.map(gameCard));
  const limits = state.limits || {};
  say(message || copy().limit(Number(limits.maxPhrases) || 8, Number(limits.maxPhrase) || 60));
}

document.getElementById('save').addEventListener('click', async () => {
  const next = await api.save(draft());
  apply(next, next?.ok ? copy().saved : '');
});
document.getElementById('reset-all').addEventListener('click', async () => {
  const next = await api.reset('');
  apply(next, copy().reset);
});
document.getElementById('close').addEventListener('click', () => window.close());
reactionsEl.addEventListener('change', async () => {
  const result = await api.setReactions(reactionsEl.checked === true);
  if (!result?.ok) {
    reactionsEl.checked = state?.reactions === true;
    say(`${copy().failed}${result?.error || ''}`);
    return;
  }
  state.reactions = result.reactions === true;
  reactionsEl.checked = state.reactions;
  say(copy().reactions);
});

say(copy().loading);
api.state().then((next) => apply(next)).catch((error) => say(`${copy().failed}${String(error?.message || error)}`));
