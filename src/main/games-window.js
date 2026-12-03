'use strict';
const GAMES = Object.freeze({ 'tic-tac-toe': 'Morpion', 'connect-four': 'Puissance 4', 'rock-paper-scissors': 'Pierre-feuille-ciseaux', '2048': '2048' });

const REACTIONS = Object.freeze({
  'tic-tac-toe': new Set(['blocked', 'threat', 'draw', 'user-win', 'capri-win']),
  'connect-four': new Set(['threat', 'draw', 'user-win', 'capri-win']),
  'rock-paper-scissors': new Set(['round-win', 'round-loss', 'round-draw', 'streak', 'user-win', 'capri-win']),
  '2048': new Set(['win', 'game-over', 'big-merge', 'high-tile']),
});

function createGamesWindow({ BrowserWindow, ipcMain, preload, screen = null, lang = () => 'fr', protocolUrl = 'capri://app/src/renderer/game.html', onReaction = () => {} }) {
  const windows = new Map();
  const pendingMoves = new Map();
  let moveSerial = 0;
  const owns = (event) => [...windows.values()].some((win) => win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);
  const open = (id) => {
    const game = String(id || ''); if (!Object.hasOwn(GAMES, game)) return { ok: false, error: 'Jeu inconnu.' };
    const current = windows.get(game);
    if (current && !current.isDestroyed()) { current.show(); current.focus(); return { ok: true, reused: true }; }
    const area = screen?.getPrimaryDisplay?.().workAreaSize || { width: 1280, height: 800 };
    const desired = game === '2048' ? { width: 570, height: 760 }
      : game === 'connect-four' ? { width: 600, height: 760 }
        : game === 'rock-paper-scissors' ? { width: 540, height: 520 }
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
    onReaction({ game, reaction: name });
    return { ok: true };
  });
  // A column asked in chat or during a call reaches only the open Connect Four window. The window
  // stays the owner of the grid: it applies the move (or refuses it) and reports what happened.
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
  const moveConnect4 = (column) => {
    const win = windows.get('connect-four');
    if (!win || win.isDestroyed()) return Promise.resolve({ ok: false, error: 'not-open' });
    const col = Number(column);
    if (!Number.isInteger(col) || col < 1 || col > 7) return Promise.resolve({ ok: false, error: 'bad-column' });
    const requestId = `c4-${++moveSerial}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pendingMoves.delete(requestId); resolve({ ok: false, error: 'timeout' }); }, 2000);
      pendingMoves.set(requestId, { resolve, timer, win });
      win.webContents.send('games:command', { id: requestId, game: 'connect-four', column: col - 1 });
    });
  };
  return { open, moveConnect4, close: (id) => windows.get(id)?.close(), isOpen: (id) => Boolean(windows.get(id) && !windows.get(id).isDestroyed()), list: () => Object.keys(GAMES) };
}
module.exports = { GAMES, createGamesWindow };
