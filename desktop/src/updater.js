'use strict';

const { Notification, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const { APP_TITLE, UPDATE_NOTIFICATION, UPDATE_CHECK_MS } = require('./logic');

/**
 * GitHub Releases feed (latest.yml published by electron-builder).
 * crossOriginHeaders is required by electron-updater 6.8+: public release
 * assets redirect to a CDN, and no app credentials may follow that redirect.
 * Install happens on quit/restart (autoInstallOnAppQuit), not the moment the
 * download finishes. The notification click restarts immediately.
 */
function setupUpdater({ app, getWindow }) {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.crossOriginHeaders = () => [];
  if ('autoInstallEvent' in autoUpdater) autoUpdater.autoInstallEvent = 'onQuit';
  autoUpdater.logger = {
    info() {},
    debug() {},
    warn(...args) { console.warn('[güncelleme]', ...args); },
    error(...args) { console.error('[güncelleme]', ...args); }
  };

  let ready = false;
  let timer = null;

  function installNow() {
    if (!ready) return;
    ready = false;
    autoUpdater.quitAndInstall(true, true);
  }

  function announce() {
    if (Notification.isSupported()) {
      const note = new Notification({
        title: APP_TITLE,
        body: UPDATE_NOTIFICATION
      });
      note.on('click', installNow);
      note.show();
      return;
    }
    const parent = getWindow();
    dialog.showMessageBox(parent && !parent.isDestroyed() ? parent : undefined, {
      type: 'info',
      title: APP_TITLE,
      message: UPDATE_NOTIFICATION,
      buttons: ['Yeniden başlat', 'Sonra'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    }).then(result => {
      if (result.response === 0) installNow();
    }).catch(() => {});
  }

  autoUpdater.on('error', () => {});
  autoUpdater.on('update-downloaded', () => {
    ready = true;
    announce();
  });

  function check() {
    if (!app.isPackaged) return Promise.resolve(null);
    return autoUpdater.checkForUpdates().catch(() => null);
  }

  function start() {
    check();
    if (timer) clearInterval(timer);
    timer = setInterval(check, UPDATE_CHECK_MS);
  }

  return {
    start,
    check,
    isReady: () => ready,
    installNow
  };
}

module.exports = { setupUpdater };
