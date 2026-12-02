'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zonePicker', Object.freeze({
  pick: (rect) => ipcRenderer.invoke('zone-picker:pick', rect),
  cancel: () => ipcRenderer.invoke('zone-picker:cancel'),
}));
