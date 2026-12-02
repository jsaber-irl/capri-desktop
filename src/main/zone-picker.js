'use strict';

// Pick one screen rectangle where Capri's clicks are refused. The window covers
// the primary display, transparent and on top; the renderer sends the two
// corners of the drag and this module clamps them into display coordinates.

const MIN_SIZE = 16;
const MAX_ZONES = 32;

function normalizeRect(value, bounds) {
  const x1 = Number(value?.x1);
  const y1 = Number(value?.y1);
  const x2 = Number(value?.x2);
  const y2 = Number(value?.y2);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  const x = Math.max(0, Math.min(Math.round(left), bounds.width));
  const y = Math.max(0, Math.min(Math.round(top), bounds.height));
  const w = Math.min(Math.round(width), bounds.width - x);
  const h = Math.min(Math.round(height), bounds.height - y);
  if (w < MIN_SIZE || h < MIN_SIZE) return null;
  return { x: bounds.x + x, y: bounds.y + y, width: w, height: h };
}

function createZonePicker({
  BrowserWindow, ipcMain, screen, preload, onPick = () => {},
  protocolUrl = 'capri://app/src/renderer/zone-picker.html',
}) {
  let win = null;
  const owns = (event) => Boolean(win && !win.isDestroyed()
    && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);

  function close() {
    if (win && !win.isDestroyed()) win.close();
    win = null;
  }

  function open() {
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
      return win;
    }
    const { bounds } = screen.getPrimaryDisplay();
    win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      title: 'Capri // Zone d’exclusion',
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.once('ready-to-show', () => {
      if (!win || win.isDestroyed()) return;
      win.show();
      win.focus();
    });
    win.on('closed', () => { win = null; });
    win.loadURL(protocolUrl);
    return win;
  }

  ipcMain.handle('zone-picker:pick', (event, value) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const rect = normalizeRect(value, screen.getPrimaryDisplay().bounds);
    if (!rect) return { ok: false, error: `Zone trop petite : au moins ${MIN_SIZE} pixels.` };
    close();
    try { onPick(rect); } catch { /* a bad callback must not keep the overlay open */ }
    return { ok: true, rect };
  });

  ipcMain.handle('zone-picker:cancel', (event) => {
    if (owns(event)) close();
    return { ok: true };
  });

  return { open, close };
}

module.exports = { createZonePicker, normalizeRect, MIN_SIZE, MAX_ZONES };
