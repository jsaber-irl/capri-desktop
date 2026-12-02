'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('capriActionJournal', Object.freeze({
  read: () => ipcRenderer.invoke('action-journal:read'),
  exportJournal: () => ipcRenderer.invoke('action-journal:export'),
}));
