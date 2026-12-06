'use strict';
const { createReactionGate } = require('./game-reactions');

const GAMES = Object.freeze({ 'tic-tac-toe': 'Morpion', 'connect-four': 'Puissance 4', 'rock-paper-scissors': 'Pierre-feuille-ciseaux', '2048': '2048', pong: 'Pong' });

const REACTIONS = Object.freeze({
  'tic-tac-toe': new Set(['blocked', 'threat', 'draw', 'user-win', 'capri-win']),
  'connect-four': new Set(['threat', 'draw', 'user-win', 'capri-win']),
  'rock-paper-scissors': new Set(['round-win', 'round-loss', 'round-draw', 'streak', 'user-win', 'capri-win']),
  '2048': new Set(['win', 'game-over', 'big-merge', 'high-tile']),
  pong: new Set(['user-win', 'capri-win']),
});

// What a chat command may ask a game window to do. The window still owns its board: it applies the
// move (or refuses it) and reports what happened.
const COMMANDS = new Set(['move', 'reset', 'stop']);
const COMMAND_TIMEOUT_MS = 2000;

function createGamesWindow({
  BrowserWindow, ipcMain, preload, screen = null, lang = () => 'fr',
  protocolUrl = 'capri://app/src/renderer/game.html', onReaction = () => {},
  // The reaction switch and its bounds come from Main, never from a game window: see game-reactions.js.
  reactionsEnabled = () => true, now = () => Date.now(), minIntervalMs, maxPerSession,
}) {
  const windows = new Map();
  const pendingMoves = new Map();
  let moveSerial = 0;
  const gate = createReactionGate({ enabled: reactionsEnabled, now, minIntervalMs, maxPerSession });
  const owns = (event) => [...windows.values()].some((win) => win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);
  const open = (id) => {
    const game = String(id || ''); if (!Object.hasOwn(GAMES, game)) return { ok: false, error: 'Jeu inconnu.' };
    const current = windows.get(game);
    if (current && !current.isDestroyed()) { current.show(); current.focus(); return { ok: true, reused: true }; }
    gate.reset(game); // a window opened again is a new game session for its reactions
    const area = screen?.getPrimaryDisplay?.().workAreaSize || { width: 1280, height: 800 };
    const desired = game === 'pong' ? { width: 700, height: 580 }
      : game === '2048' ? { width: 570, height: 760 }
      : game === 'connect-four' ? { width: 600, height: 760 }
        : game === 'rock-paper-scissors' ? { width: 540, height: 570 }
          : { width: 560, height: 800 };
    const width = Math.min(desired.width, Math.max(1, area.width - 32));
    const height = Math.min(desired.height, Math.max(1, area.height - 48));
    const locale = ['fr', 'en', 'ru'].includes(typeof lang === 'function' ? lang() : lang) ? (typeof lang === 'function' ? lang() : lang) : 'fr';
    const win = new BrowserWindow({ width, height, minWidth: Math.min(320, width), minHeight: Math.min(400, height), title: `Capri // ${GAMES[game]}`, frame: true, show: false, autoHideMenuBar: true, webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    windows.set(game, win);
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => {
      if (windows.get(game) === win) windows.delete(game);
      for (const [requestId, item] of pendingMoves) {
        if (item.win !== win) continue;
        pendingMoves.delete(requestId);
        clearTimeout(item.timer);
        item.resolve({ ok: false, error: 'closed' });
      }
    });
    win.loadURL(`${protocolUrl}?game=${encodeURIComponent(game)}&lang=${locale}`);
    return { ok: true, reused: false };
  };
  ipcMain.handle('games:close', (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const win = [...windows.values()].find((item) => item.webContents === event.sender);
    win?.close(); return { ok: Boolean(win) };
  });
  ipcMain.handle('games:reaction', (event, reaction) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const game = [...windows].find(([, win]) => win?.webContents === event.sender)?.[0];
    const name = String(reaction || '');
    if (!REACTIONS[game]?.has(name)) return { ok: false, error: 'Réaction inconnue.' };
    // The switch, the interval and the session count all live here, so a window cannot flood her.
    const allowed = gate.allow(game, name);
    if (!allowed.ok) return { ok: false, reason: allowed.reason };
    onReaction({ game, reaction: name });
    return { ok: true, reason: '' };
  });
  // A column or a cell asked in chat or during a call reaches only the open window of that game.
  // The window stays the owner of the grid: it applies the move (or refuses it) and reports back.
  ipcMain.on('games:move-result', (event, result) => {
    if (!owns(event)) return;
    const requestId = String(result?.id || '');
    const item = pendingMoves.get(requestId);
    if (!item) return;
    pendingMoves.delete(requestId);
    clearTimeout(item.timer);
    if (result?.ok === true) item.resolve({ ok: true });
    else item.resolve({ ok: false, error: String(result?.error || 'rejected') });
  });
  const sendToGame = (game, payload, timeout = COMMAND_TIMEOUT_MS) => {
    const win = windows.get(game);
    if (!win || win.isDestroyed()) return Promise.resolve({ ok: false, error: 'not-open' });
    const requestId = `${game}-${++moveSerial}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pendingMoves.delete(requestId); resolve({ ok: false, error: 'timeout' }); }, timeout);
      pendingMoves.set(requestId, { resolve, timer, win });
      win.webContents.send('games:command', { id: requestId, game, ...payload });
    });
  };
  const moveConnect4 = (column) => {
    const col = Number(column);
    if (!Number.isInteger(col) || col < 1 || col > 7) return Promise.resolve({ ok: false, error: 'bad-column' });
    return sendToGame('connect-four', { action: 'move', column: col - 1 });
  };
  // A cell is asked the way it is drawn: 1 to 9, top left to bottom right.
  const moveTicTacToe = (cell) => {
    const number = Number(cell);
    if (!Number.isInteger(number) || number < 1 || number > 9) return Promise.resolve({ ok: false, error: 'bad-cell' });
    return sendToGame('tic-tac-toe', { action: 'move', cell: number });
  };
  // Starting over waits for the window to say it did; stopping closes the window, so it is not
  // waited on (the window answers and closes itself).
  const commandGame = (game, action) => {
    const id = String(game || '');
    const name = String(action || '');
    if (!Object.hasOwn(GAMES, id)) return Promise.resolve({ ok: false, error: 'unknown-game' });
    if (!COMMANDS.has(name)) return Promise.resolve({ ok: false, error: 'unknown-command' });
    const win = windows.get(id);
    if (!win || win.isDestroyed()) return Promise.resolve({ ok: false, error: 'not-open' });
    if (name === 'stop') {
      win.webContents.send('games:command', { id: `stop-${++moveSerial}`, game: id, action: 'stop' });
      gate.reset(id);
      return Promise.resolve({ ok: true });
    }
    gate.reset(id);
    return sendToGame(id, { action: 'reset' });
  };
  return {
    open,
    moveConnect4,
    moveTicTacToe,
    commandGame,
    reactionGate: gate,
    close: (id) => windows.get(id)?.close(),
    isOpen: (id) => Boolean(windows.get(id) && !windows.get(id).isDestroyed()),
    list: () => Object.keys(GAMES),
  };
}
module.exports = { GAMES, createGamesWindow };
