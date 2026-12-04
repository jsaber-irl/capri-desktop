'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('capriGameCommands', Object.freeze({
  state: () => ipcRenderer.invoke('games:commands-get'),
  save: (commands) => ipcRenderer.invoke('games:commands-set', commands && typeof commands === 'object' ? commands : {}),
  reset: (game) => ipcRenderer.invoke('games:commands-reset', String(game || '')),
  setReactions: (on) => ipcRenderer.invoke('games:reactions-set', on === true),
}));
