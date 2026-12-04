'use strict';

// The window where you say what each local game answers to. It edits one configuration value
// (`gameCommands`, the phrases you added) and the reaction switch; the defaults are shown beside
// each field and are never deleted by clearing one, so "reset" only puts your own back to none.
//
// Nothing here runs a game: a saved phrase is read by her chat (src/renderer/js/chat.js) before a
// game is started, a move is played, or a board is reset or stopped.

const {
  normalizeGameCommands, defaultsFor, GAME_IDS, ACTIONS, MAX_PHRASES, MAX_PHRASE,
} = require('../renderer/games/commands');

function createGameCommandsWindow({
  BrowserWindow, ipcMain, preload, config,
  lang = () => 'fr',
  isOverlay = () => false,
  protocolUrl = 'capri://app/src/renderer/game-commands.html',
}) {
  let win = null;
  const owns = (event) => Boolean(win && !win.isDestroyed()
    && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);
  const allowed = (event) => owns(event) || isOverlay(event) === true;
  const language = () => {
    const value = String(lang() || 'fr');
    return ['fr', 'en', 'ru'].includes(value) ? value : 'fr';
  };
  const saved = () => normalizeGameCommands(config.load()?.gameCommands);

  function snapshot() {
    const code = language();
    const cfg = config.load();
    const commands = normalizeGameCommands(cfg?.gameCommands);
    return {
      ok: true,
      lang: code,
      games: [...GAME_IDS],
      actions: [...ACTIONS], // the window drops "move" for a game that has no move command
      commands,
      defaults: Object.fromEntries(GAME_IDS.map((game) => [game, Object.fromEntries(
        ACTIONS.map((action) => [action, defaultsFor(game, action, code)]),
      )])),
      reactions: cfg?.gameReactions !== false,
      limits: { maxPhrases: MAX_PHRASES, maxPhrase: MAX_PHRASE },
    };
  }

  function show() {
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
      return win;
    }
    win = new BrowserWindow({
      width: 880,
      height: 760,
      minWidth: 620,
      minHeight: 480,
      title: 'Capri // Jeux — commandes',
      backgroundColor: '#080a10',
      autoHideMenuBar: true,
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.once('ready-to-show', () => win?.show());
    win.on('closed', () => { win = null; });
    win.loadURL(protocolUrl);
    return win;
  }

  ipcMain.handle('games:commands-get', (event) => (allowed(event) ? snapshot() : { ok: false, error: 'Accès refusé.' }));

  // The whole value at once: the window sends what it shows, Main keeps only what it recognises,
  // and what comes back is what was really stored.
  ipcMain.handle('games:commands-set', (event, patch) => {
    if (!allowed(event)) return { ok: false, error: 'Accès refusé.' };
    try {
      const commands = normalizeGameCommands(patch);
      config.save({ gameCommands: commands });
      return snapshot();
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 180) };
    }
  });

  // '' clears every game; one game's id clears only the phrases you added there.
  ipcMain.handle('games:commands-reset', (event, game) => {
    if (!allowed(event)) return { ok: false, error: 'Accès refusé.' };
    const id = String(game || '');
    try {
      if (!id) config.save({ gameCommands: {} });
      else {
        const next = { ...saved() };
        delete next[id];
        config.save({ gameCommands: next });
      }
      return snapshot();
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 180) };
    }
  });

  ipcMain.handle('games:reactions-set', (event, on) => {
    if (!allowed(event)) return { ok: false, error: 'Accès refusé.' };
    if (typeof on !== 'boolean') return { ok: false, error: 'Valeur invalide.' };
    config.save({ gameReactions: on });
    return { ok: true, reactions: config.load()?.gameReactions !== false };
  });

  // The overlay's entry point (her circular menu, Tools section).
  ipcMain.handle('tools:game-commands-open', (event) => (allowed(event)
    ? (show(), { ok: true })
    : { ok: false, error: 'Accès refusé.' }));

  return {
    show,
    close: () => win?.close(),
    isOpen: () => Boolean(win && !win.isDestroyed()),
    saved,
  };
}

module.exports = { createGameCommandsWindow };
