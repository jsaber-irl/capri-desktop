'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('dataTools', Object.freeze({
  inventory: () => ipcRenderer.invoke('data-tools:inventory'),
  captureScreen: (label = '') => ipcRenderer.invoke('data-tools:capture-screen', { label: String(label || '').slice(0, 120) }),
  chooseVault: () => ipcRenderer.invoke('data-tools:choose-vault'),
  importMarkdown: (names) => ipcRenderer.invoke('data-tools:import', { names: Array.isArray(names) ? names : [] }),
  exportMarkdown: (selected) => ipcRenderer.invoke('data-tools:export', Array.isArray(selected) ? selected : []),
  clearCategory: (category) => ipcRenderer.invoke('data-tools:clear-category', String(category || '')),
  deleteEntry: (category, id) => ipcRenderer.invoke('data-tools:delete-entry', String(category || ''), String(id || '')),
  previewRetention: (request = {}) => ipcRenderer.invoke('data-tools:preview-retention', {
    days: request.days === '' || request.days === null ? '' : Number(request.days),
    category: String(request.category || ''),
  }),
  setRetention: (days, category = '') => ipcRenderer.invoke('data-tools:set-retention', {
    days: days === '' || days === null ? '' : Number(days),
    category: String(category || ''),
  }),
  purgeAll: () => ipcRenderer.invoke('data-tools:purge-all'),
  receipts: (limit = 5) => ipcRenderer.invoke('data-tools:receipts', { limit: Number(limit) || 5 }),
  exportReceipt: (id = '') => ipcRenderer.invoke('data-tools:export-receipt', { id: String(id || '') }),
}));
