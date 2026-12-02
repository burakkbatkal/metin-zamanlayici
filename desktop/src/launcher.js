'use strict';

const { BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { APP_TITLE } = require('./logic');

/**
 * Small frameless patcher window shown before the timer window.
 * onUserClose runs only when the player closes it with the × button.
 */
function createLauncher({ version, notes, iconFile, onUserClose }) {
  const win = new BrowserWindow({
    width: 480,
    height: 410,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: true,
    fullscreenable: false,
    center: true,
    backgroundColor: '#0b0907',
    title: APP_TITLE,
    icon: iconFile,
    webPreferences: {
      preload: path.join(__dirname, 'launcher-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });
  win.setMenuBarVisibility(false);
  let closing = false;
  let latest = null;

  const onClose = event => {
    if (event.sender === win.webContents && !closing) {
      closing = true;
      if (onUserClose) onUserClose();
    }
  };
  ipcMain.on('mz-launcher-close', onClose);
  win.on('closed', () => {
    ipcMain.removeListener('mz-launcher-close', onClose);
    if (!closing) {
      closing = true;
      if (onUserClose) onUserClose();
    }
  });
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const loaded = win.loadFile(path.join(__dirname, 'launcher.html')).then(() => {
    if (win.isDestroyed()) return;
    win.webContents.send('mz-launcher-init', { version, notes: notes || [] });
    if (latest) win.webContents.send('mz-launcher-status', latest);
    win.show();
  }).catch(() => {
    if (!win.isDestroyed()) win.show();
  });

  return {
    window: win,
    loaded,
    update(status) {
      latest = status;
      if (!win.isDestroyed() && !win.webContents.isLoading()) {
        win.webContents.send('mz-launcher-status', status);
      }
    },
    close() {
      closing = true;
      if (!win.isDestroyed()) win.destroy();
    },
    focus() {
      if (win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  };
}

module.exports = { createLauncher };
