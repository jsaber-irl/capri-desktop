'use strict';

// The window that lists the curated mods: one card per entry with a real preview, your own stars, and
// one button to put it on this PC. It is built like the game windows: its own page, a narrow preload,
// and Main as the only place that writes anything.
//
// The window itself installs nothing: `install(id)` and `rate(id, stars)` come from Main, which owns
// the mods folder, the validation and the configuration. A download never lands here either: Main
// fetches, validates and imports it, then sends the list again.

function createModsWindow({
  BrowserWindow,
  ipcMain,
  preload,
  lang = () => 'fr',
  isOverlay = () => false,
  list = () => ({ entries: [], error: '' }),
  install = async () => { throw new Error('Installing is not available here.'); },
  rate = () => 0,
  protocolUrl = 'capri://app/src/renderer/mods-directory.html',
}) {
  let win = null;
  const owns = (event) => Boolean(win && !win.isDestroyed()
    && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);
  const allowed = (event) => owns(event) || isOverlay(event) === true;
  const language = () => {
    const value = String(lang() || 'fr');
    return ['fr', 'en', 'ru'].includes(value) ? value : 'fr';
  };

  function snapshot() {
    let entries = [];
    let error = '';
    try {
      const result = list() || {};
      entries = Array.isArray(result.entries) ? result.entries : [];
      error = String(result.error || '');
    } catch (problem) {
      error = String(problem?.message || problem).slice(0, 240);
    }
    return { ok: true, lang: language(), entries, error };
  }

  function show() {
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
      return win;
    }
    win = new BrowserWindow({
      width: 900,
      height: 780,
      minWidth: 620,
      minHeight: 480,
      title: 'Capri // Mods',
      backgroundColor: '#080a10',
      autoHideMenuBar: true,
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.once('ready-to-show', () => win?.show());
    win.on('closed', () => { win = null; });
    win.loadURL(`${protocolUrl}?lang=${encodeURIComponent(language())}`);
    return win;
  }

  ipcMain.handle('mods:directory-get', (event) => (allowed(event) ? snapshot() : { ok: false, error: 'Access denied.' }));

  ipcMain.handle('mods:directory-install', async (event, id) => {
    if (!allowed(event)) return { ok: false, error: 'Access denied.' };
    try {
      await install(String(id || ''));
      return snapshot();
    } catch (error) {
      const next = snapshot();
      return { ...next, error: String(error?.message || error).slice(0, 240) };
    }
  });

  ipcMain.handle('mods:directory-rate', (event, id, stars) => {
    if (!allowed(event)) return { ok: false, error: 'Access denied.' };
    try {
      const rating = rate(String(id || ''), Number(stars));
      return { ok: true, rating };
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 240) };
    }
  });

  ipcMain.handle('mods:directory-close', (event) => {
    if (!owns(event)) return { ok: false, error: 'Access denied.' };
    win?.close();
    return { ok: true };
  });

  // The overlay's entry point: her circular menu and the system tray.
  ipcMain.handle('mods:directory-open', (event) => (allowed(event)
    ? (show(), { ok: true })
    : { ok: false, error: 'Access denied.' }));

  return {
    show,
    close: () => win?.close(),
    isOpen: () => Boolean(win && !win.isDestroyed()),
    snapshot,
  };
}

module.exports = { createModsWindow };
