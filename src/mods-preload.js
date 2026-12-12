'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('capriModsDirectory', Object.freeze({
  get: () => ipcRenderer.invoke('mods:directory-get'),
  install: (id) => ipcRenderer.invoke('mods:directory-install', String(id || '')),
  rate: (id, stars) => ipcRenderer.invoke('mods:directory-rate', String(id || ''), Number(stars) || 0),
  close: () => ipcRenderer.invoke('mods:directory-close'),
}));
