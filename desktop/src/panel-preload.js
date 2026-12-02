'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/** The panel page has no site and no database: it only shows rows the main process sends. */
contextBridge.exposeInMainWorld('mzPanel', {
  onRows(callback) {
    ipcRenderer.on('mz-panel-rows', (_event, rows) => callback(rows));
  },
  onStyle(callback) {
    ipcRenderer.on('mz-panel-style', (_event, style) => callback(style));
  },
  onFlash(callback) {
    ipcRenderer.on('mz-panel-flash', (_event, channel) => callback(channel));
  },
  onWarn(callback) {
    ipcRenderer.on('mz-panel-warn', (_event, text) => callback(text));
  },
  hover(over) {
    ipcRenderer.send('mz-panel', { type: 'hover', over: !!over });
  },
  drag(phase) {
    ipcRenderer.send('mz-panel', { type: 'drag', phase: phase === 'start' ? 'start' : 'end' });
  },
  fit(height) {
    ipcRenderer.send('mz-panel', { type: 'fit', height: Number(height) });
  },
  close() {
    ipcRenderer.send('mz-panel', { type: 'close' });
  },
  ready() {
    ipcRenderer.send('mz-panel', { type: 'ready' });
  }
});
