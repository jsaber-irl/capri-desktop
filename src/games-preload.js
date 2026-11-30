'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('gameWindow', Object.freeze({
  close: () => ipcRenderer.invoke('games:close'),
  react: (reaction) => ipcRenderer.invoke('games:reaction', String(reaction || '')),
  // a column asked in chat or during a call, forwarded by Main to this open window only
  onCommand: (fn) => {
    const listener = (_event, payload) => fn(payload || {});
    ipcRenderer.on('games:command', listener);
    return () => ipcRenderer.removeListener('games:command', listener);
  },
  moveResult: (result) => ipcRenderer.send('games:move-result', { id: String(result?.id || ''), ok: result?.ok === true, error: String(result?.error || '') }),
}));
