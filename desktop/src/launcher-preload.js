'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mzLauncher', {
  onInit(callback) {
    ipcRenderer.on('mz-launcher-init', (_event, data) => callback(data));
  },
  onStatus(callback) {
    ipcRenderer.on('mz-launcher-status', (_event, data) => callback(data));
  },
  close() {
    ipcRenderer.send('mz-launcher-close');
  }
});
