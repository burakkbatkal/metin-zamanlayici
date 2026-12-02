'use strict';

const fs = require('fs');
const path = require('path');
const { Notification, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const {
  APP_TITLE,
  UPDATE_NOTIFICATION,
  UPDATE_CHECK_MS,
  LAUNCHER_CHECK_TIMEOUT_MS,
  LAUNCHER_STALL_MS,
  LAUNCHER_TEXT,
  downloadStatus
} = require('./logic');

const LOG_LIMIT = 256 * 1024;

function createLog(app) {
  let file = null;
  try {
    file = path.join(app.getPath('userData'), 'updater.log');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > LOG_LIMIT) {
      fs.renameSync(file, `${file}.old`);
    }
  } catch {
    file = null;
  }
  function log(...parts) {
    const text = parts.map(part => {
      if (part instanceof Error) return part.stack || part.message;
      if (typeof part === 'string') return part;
      try { return JSON.stringify(part); } catch { return String(part); }
    }).join(' ');
    const line = `${new Date().toISOString()} ${text}\n`;
    if (!file) return;
    try { fs.appendFileSync(file, line); } catch { /* logging must never break the app */ }
  }
  log.file = file;
  return log;
}

/**
 * GitHub Releases feed (latest.yml published by electron-builder).
 *
 * Startup: runStartup() is used by the launcher window. It checks, downloads
 * with progress and installs immediately (quitAndInstall, silent, run after),
 * and it never blocks: timeouts and errors just resolve so the timer opens.
 *
 * While running: a check every UPDATE_CHECK_MS. A finished download shows the
 * restart prompt, and also installs on quit.
 *
 * Every updater event and error goes to updater.log in userData.
 */
function setupUpdater({ app, getWindow }) {
  const log = createLog(app);
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = {
    info: (...args) => log('[info]', ...args),
    debug: (...args) => log('[debug]', ...args),
    warn: (...args) => log('[warn]', ...args),
    error: (...args) => log('[error]', ...args)
  };

  let ready = false;
  let readyVersion = null;
  let timer = null;
  let hook = null;

  log('updater hazır', {
    version: app.getVersion(),
    packaged: app.isPackaged,
    feed: 'github burakkbatkal/metin-zamanlayici'
  });

  function installNow() {
    if (!ready) return;
    ready = false;
    log('quitAndInstall (silent, run after)');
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

  function emit(name, ...args) {
    if (hook && typeof hook[name] === 'function') hook[name](...args);
  }

  autoUpdater.on('checking-for-update', () => { log('olay: checking-for-update'); emit('checking'); });
  autoUpdater.on('update-available', info => {
    log('olay: update-available', info && info.version);
    emit('available', info);
  });
  autoUpdater.on('update-not-available', info => {
    log('olay: update-not-available', info && info.version);
    emit('notAvailable', info);
  });
  autoUpdater.on('download-progress', progress => {
    emit('progress', progress);
  });
  autoUpdater.on('error', error => {
    log('olay: error', error);
    emit('error', error);
  });
  autoUpdater.on('update-downloaded', info => {
    log('olay: update-downloaded', info && info.version);
    ready = true;
    readyVersion = info && info.version;
    if (hook && hook.downloaded) {
      hook.downloaded(info);
      return;
    }
    announce();
  });

  function check() {
    if (!app.isPackaged) return Promise.resolve(null);
    log('arka plan kontrolü');
    return autoUpdater.checkForUpdates().catch(error => {
      log('kontrol hatası', error);
      return null;
    });
  }

  /**
   * Launcher flow. onStatus receives { stage, text, percent?, detail? }.
   * Resolves with 'none' | 'installing' | 'failed' | 'timeout' after quitAndInstall
   * was started ('installing') or when the timer window may open.
   */
  function runStartup(onStatus) {
    const send = status => { try { onStatus(status); } catch { /* ui may be gone */ } };
    if (!app.isPackaged) {
      log('geliştirme modu, güncelleme atlandı');
      send({ stage: 'uptodate', text: LAUNCHER_TEXT.uptodate, percent: 100 });
      return Promise.resolve('none');
    }

    return new Promise(resolve => {
      let settled = false;
      let checkTimer = null;
      let stallTimer = null;
      let version = '';

      function finish(result, status) {
        if (settled) return;
        settled = true;
        clearTimeout(checkTimer);
        clearTimeout(stallTimer);
        hook = null;
        log('açılış sonucu:', result);
        if (status) send(status);
        resolve(result);
      }

      function armStall() {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          log('indirme takıldı, zamanlayıcı açılıyor');
          finish('failed', { stage: 'failed', text: LAUNCHER_TEXT.failed });
        }, LAUNCHER_STALL_MS);
      }

      hook = {
        checking() { send({ stage: 'checking', text: LAUNCHER_TEXT.checking }); },
        notAvailable() {
          finish('none', { stage: 'uptodate', text: LAUNCHER_TEXT.uptodate, percent: 100 });
        },
        available(info) {
          clearTimeout(checkTimer);
          version = (info && info.version) || '';
          send(downloadStatus(version, { percent: 0, transferred: 0, total: 0 }));
          armStall();
        },
        progress(progress) {
          armStall();
          send(downloadStatus(version, progress));
        },
        error() {
          finish('failed', { stage: 'failed', text: LAUNCHER_TEXT.failed });
        },
        downloaded() {
          if (settled) return;
          clearTimeout(stallTimer);
          send({ stage: 'installing', text: LAUNCHER_TEXT.installing, percent: 100 });
          settled = true;
          hook = null;
          setTimeout(() => {
            try {
              installNow();
            } catch (error) {
              log('kurulum başlatılamadı', error);
            }
            resolve('installing');
          }, 900);
        }
      };

      checkTimer = setTimeout(() => {
        log(`kontrol ${LAUNCHER_CHECK_TIMEOUT_MS} ms içinde bitmedi`);
        finish('timeout', { stage: 'failed', text: LAUNCHER_TEXT.failed });
      }, LAUNCHER_CHECK_TIMEOUT_MS);

      send({ stage: 'checking', text: LAUNCHER_TEXT.checking });
      log('açılış kontrolü başladı');
      autoUpdater.checkForUpdates().catch(error => {
        log('açılış kontrolü hatası', error);
        finish('failed', { stage: 'failed', text: LAUNCHER_TEXT.failed });
      });
    });
  }

  function start() {
    if (timer) clearInterval(timer);
    timer = setInterval(check, UPDATE_CHECK_MS);
  }

  return {
    start,
    check,
    runStartup,
    log,
    isReady: () => ready,
    readyVersion: () => readyVersion,
    installNow
  };
}

module.exports = { setupUpdater };
