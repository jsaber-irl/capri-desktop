'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('capriEditor', Object.freeze({
  start: () => ipcRenderer.invoke('editor:start'),
  goto: (cb) => ipcRenderer.on('editor:goto', (_event, dir) => { if (typeof cb === 'function') cb(String(dir || '')); }),
  list: (dir) => ipcRenderer.invoke('editor:list', dir),
  read: (file) => ipcRenderer.invoke('editor:read', file),
  preview: (file) => ipcRenderer.invoke('editor:preview', file),
  mkdir: (dir, name) => ipcRenderer.invoke('editor:mkdir', dir, name),
  openExternal: (file) => ipcRenderer.invoke('editor:open-external', file),
  open: () => ipcRenderer.invoke('editor:open'),
  save: (text, binary) => ipcRenderer.invoke('editor:save', text, Boolean(binary)),
  saveAs: (text, binary) => ipcRenderer.invoke('editor:save-as', text, Boolean(binary)),
  saveImage: (dataUrl, name) => ipcRenderer.invoke('editor:save-image', String(dataUrl || ''), String(name || '')),
  savePdf: (file, edits) => ipcRenderer.invoke('editor:save-pdf', String(file || ''), edits),
  dirty: (value) => ipcRenderer.invoke('editor:dirty', Boolean(value)),
}));
