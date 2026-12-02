'use strict';

// A read-only window for the action journal: what Capri did, when, on what, and
// why it was refused. Clearing it stays in the tray menu; this window can read,
// refresh and export a copy, never edit an entry.

const fs = require('node:fs');
const path = require('node:path');
const { journalExport, journalFileName } = require('./action-journal-export');

function createActionJournalWindow({
  BrowserWindow, ipcMain, preload, entries, dialog,
  documentsPath = () => require('electron').app.getPath('documents'),
  now = Date.now,
  fsx = fs,
  protocolUrl = 'capri://app/src/renderer/action-journal.html',
}) {
  let win = null;
  const owns = (event) => Boolean(win && !win.isDestroyed()
    && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);

  function show() {
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
      return win;
    }
    win = new BrowserWindow({
      width: 940,
      height: 680,
      minWidth: 620,
      minHeight: 420,
      title: 'Capri // Journal des actions',
      backgroundColor: '#080a10',
      autoHideMenuBar: true,
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.once('ready-to-show', () => win?.show());
    win.on('closed', () => { win = null; });
    win.loadURL(protocolUrl);
    return win;
  }

  ipcMain.handle('action-journal:read', (event) => (owns(event)
    ? { ok: true, entries: entries() }
    : { ok: false, error: 'Accès refusé.' }));

  // A copy the user names, written only after the dialog is accepted. The journal
  // holds short labels, never typed text or page content; the export copies the
  // six guarded fields and nothing else.
  ipcMain.handle('action-journal:export', async (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    try {
      const result = await dialog.showSaveDialog(win, {
        title: 'Exporter le journal des actions',
        defaultPath: path.join(documentsPath(), journalFileName(now())),
        filters: [{ name: 'Journal JSON', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      const target = result.filePath.toLowerCase().endsWith('.json') ? result.filePath : `${result.filePath}.json`;
      const payload = journalExport(entries(), { now: now() });
      fsx.writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
      try { fsx.chmodSync(target, 0o600); } catch {}
      return { ok: true, path: target, count: payload.entries.length };
    } catch (error) {
      return { ok: false, error: `Export impossible : ${String(error?.message || error).slice(0, 180)}` };
    }
  });

  return { show, close: () => win?.close(), isOpen: () => Boolean(win && !win.isDestroyed()) };
}

module.exports = { createActionJournalWindow };
