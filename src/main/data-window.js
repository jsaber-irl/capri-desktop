'use strict';

const path = require('node:path');

function createDataWindow({ BrowserWindow, ipcMain, dialog, preload, protocolUrl = 'capri://app/src/renderer/data.html', tools, app }) {
  let win = null;
  let selectedVault = null;
  let selectedFiles = [];
  const owns = (event) => Boolean(win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);
  const authorized = (event, action) => owns(event) ? action() : { ok: false, error: 'Accès refusé.' };
  const show = () => {
    if (win && !win.isDestroyed()) { win.show(); win.focus(); return; }
    win = new BrowserWindow({ width: 820, height: 720, minWidth: 620, minHeight: 520, title: 'Capri // Données et outils', frame: true, show: false, autoHideMenuBar: true, webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    win.once('ready-to-show', () => win?.show());
    win.on('closed', () => { win = null; });
    win.loadURL(protocolUrl);
  };
  ipcMain.handle('data-tools:inventory', (event) => authorized(event, () => ({ ok: true, categories: tools.inventory(), userData: app.getPath('userData') })));
  // One screenshot, only on this explicit request, kept in screen memory. The confirmation names
  // the folder and the retention before anything is captured; a refusal takes no picture.
  ipcMain.handle('data-tools:capture-screen', async (event, request = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    if (typeof tools.captureScreen !== 'function') return { ok: false, error: 'La mémoire d’écran n’est pas disponible.' };
    const info = typeof tools.screenInfo === 'function' ? tools.screenInfo() : null;
    if (!info) return { ok: false, error: 'La mémoire d’écran n’est pas disponible.' };
    const label = typeof request?.label === 'string' ? request.label.slice(0, 120) : '';
    const retention = Number(info.retentionDays) > 0
      ? `Suppression automatique après ${Number(info.retentionDays)} jour(s).`
      : 'Conservée jusqu’à suppression manuelle.';
    const answer = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Annuler', 'Capturer'],
      defaultId: 0,
      cancelId: 0,
      message: 'Enregistrer une capture de votre écran dans la mémoire locale ?',
      detail: `Une seule image sera enregistrée dans ${info.dir}, lisible et supprimable depuis cette fenêtre. ${retention} Rien n’est envoyé à un fournisseur.`,
    });
    if (answer.response !== 1) return { ok: false, canceled: true };
    return tools.captureScreen({ label });
  });
  ipcMain.handle('data-tools:choose-vault', async (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const result = await dialog.showOpenDialog(win, { title: 'Choisir un coffre Obsidian ou dossier Markdown', properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
    try { selectedVault = result.filePaths[0]; const preview = tools.previewMarkdown(selectedVault); selectedFiles = preview.files; return preview; } catch (error) { selectedVault = null; selectedFiles = []; return { ok: false, error: error.message }; }
  });
  ipcMain.handle('data-tools:import', (event, request = {}) => authorized(event, () => {
    if (!selectedVault) return { ok: false, error: 'Choisissez d’abord un dossier Markdown.' };
    try { const names = Array.isArray(request.names) ? request.names.filter((name) => selectedFiles.some((item) => item.name === name)) : []; return tools.importMarkdown({ folder: selectedVault, names, expectedFiles: selectedFiles }); }
    catch (error) { return { ok: false, error: error.message }; }
  }));
  ipcMain.handle('data-tools:export', async (event, selected = []) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const result = await dialog.showOpenDialog(win, { title: 'Choisir le coffre Obsidian ou dossier de destination', properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
    try { return tools.exportToFolder(result.filePaths[0], Array.isArray(selected) ? selected : []); }
    catch (error) { return { ok: false, error: error.message }; }
  });
  ipcMain.handle('data-tools:clear-category', async (event, category) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const allowed = ['conversations', 'structured-memory', 'screen-memory', 'bond', 'reminders', 'preferences'];
    if (!allowed.includes(String(category))) return { ok: false, error: 'Catégorie inconnue.' };
    const answer = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Annuler', 'Supprimer'], defaultId: 0, cancelId: 0, message: `Supprimer les données « ${category} » ?`, detail: 'La suppression sera vérifiée sur le stockage local de Capri.' });
    if (answer.response !== 1) return { ok: false, canceled: true };
    return tools.clearCategory(String(category));
  });
  ipcMain.handle('data-tools:delete-entry', (event, category, id) => {
    if(!owns(event))return {ok:false,error:'Accès refusé.'};
    if(!['conversations','structured-memory','screen-memory','bond','reminders'].includes(String(category)))return {ok:false,error:'Catégorie inconnue.'};
    return tools.deleteEntry(String(category),String(id).slice(0,100));
  });
  ipcMain.handle('data-tools:preview-retention', (event, request = {}) => owns(event)
    ? tools.previewRetention({ days: request?.days, category: String(request?.category || '') })
    : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('data-tools:set-retention', (event, request = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const value = request && typeof request === 'object' ? request : { days: request, category: '' };
    return tools.setRetention(value.days, String(value.category || ''));
  });
  ipcMain.handle('data-tools:purge-all', async (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const answer = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Annuler', 'Purger et redémarrer'], defaultId: 0, cancelId: 0, message: 'Purger toutes les données locales de Capri ?', detail: `Cette action supprime tout le contenu de ${app.getPath('userData')}, y compris réglages, rappels, mémoires, sons utilisateur et composants téléchargés. Les sauvegardes externes et données hors de ce dossier ne sont pas incluses.` });
    if (answer.response !== 1) return { ok: false, canceled: true };
    const result = tools.purgeAll();
    if (result.ok && result.verified) setTimeout(() => { app.relaunch(); app.exit(0); }, 500);
    return result;
  });
  // Deletion receipts: a short local history of what was removed, where and when,
  // never the stored values. Reading and exporting are the only operations.
  ipcMain.handle('data-tools:receipts', (event, request = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    if (typeof tools.receipts !== 'function') return { ok: false, error: 'Les reçus ne sont pas disponibles.' };
    const limit = Math.max(1, Math.min(20, Number(request?.limit) || 5));
    return { ok: true, receipts: tools.receipts({ limit }) };
  });
  ipcMain.handle('data-tools:export-receipt', async (event, request = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    if (typeof tools.exportReceipt !== 'function') return { ok: false, error: 'Les reçus ne sont pas disponibles.' };
    const id = String(request?.id || '').slice(0, 60);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const result = await dialog.showSaveDialog(win, {
      title: 'Exporter le reçu des suppressions',
      defaultPath: path.join(app.getPath('documents'), `Capri-recu-suppressions-${stamp}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    return tools.exportReceipt({ destination: result.filePath, id });
  });
  return { show, close: () => win?.close(), isOpen: () => Boolean(win && !win.isDestroyed()) };
}

module.exports = { createDataWindow };
