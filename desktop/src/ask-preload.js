'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mzAsk', {
  onInit(callback) {
    ipcRenderer.on('mz-ask-init', (_event, data) => callback(data));
  },
  answer(value) {
    ipcRenderer.send('mz-ask-answer', value == null ? null : String(value));
  }
});
