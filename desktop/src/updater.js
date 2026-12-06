'use strict';

const fs = require('fs');
const path = require('path');
const { Notification, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const {
  APP_TITLE,
  UPDATE_NOTIFICATION,
  updateMenuLabel,
  UPDATE_CHECK_MS,
  LAUNCHER_CHECK_TIMEOUT_MS,
  LAUNCHER_STALL_MS,
  LAUNCHER_TEXT,
  LAUNCHER_MIN_DOWNLOAD_MS,
  LAUNCHER_INSTALL_HOLD_MS,
  downloadStatus,
  shownPercent,
  notesForVersion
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
 * with progress (the bar is paced so it is visible for at least 2.5 s), shows
 * "Kuruluyor…" and installs silently (quitAndInstall /S, run after; only UAC may appear),
 * and it never blocks: timeouts and errors just resolve so the timer opens.
 *
 * While running: a check every UPDATE_CHECK_MS. A finished download shows the
 * restart prompt, and also installs on quit.
 *
 * Every updater event and error goes to updater.log in userData.
 */
function setupUpdater({ app, getWindow, onStatus }) {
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
  // Pin NSIS /D= to the running install folder so a silent, already-elevated
  // update does not fall through to Program Files. /D must stay last (no web installer).
  if (process.platform === 'win32' && app.isPackaged) {
    try {
      autoUpdater.installDirectory = path.dirname(app.getPath('exe'));
      log('kurulum klasörü', autoUpdater.installDirectory);
    } catch (error) {
      log('kurulum klasörü alınamadı', error);
    }
  }

  let ready = false;
  let readyVersion = null;
  let timer = null;
  let hook = null;
  let status = { kind: 'idle' };
  let statusTimer = null;
  let lastDownloadPercent = -1;
  let userCheck = false;

  function notifyUi() {
    if (typeof onStatus === 'function') {
      try { onStatus(status); } catch { /* menu may not be ready yet */ }
    }
  }

  function setStatus(next, holdMs) {
    status = next && typeof next === 'object' ? next : { kind: 'idle' };
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
    if (holdMs && (status.kind === 'uptodate' || status.kind === 'error')) {
      statusTimer = setTimeout(() => {
        if (status.kind === 'uptodate' || status.kind === 'error') {
          status = { kind: 'idle' };
          notifyUi();
        }
      }, holdMs);
    }
    notifyUi();
  }

  function menuLabel() {
    return updateMenuLabel(status, app.getVersion());
  }

  function barLabel() {
    if (!status || status.kind === 'idle') return '';
    return menuLabel();
  }

  log('updater hazır', {
    version: app.getVersion(),
    packaged: app.isPackaged,
    feed: 'github burakkbatkal/metin-zamanlayici'
  });

  function installNow() {
    if (!ready) return;
    ready = false;
    // Silent /S: no NSIS wizard. --force-run relaunches the app. UAC may still appear.
    // The website's first-time installer is unchanged (oneClick: false).
    log('quitAndInstall (silent, run after)');
    autoUpdater.quitAndInstall(true, true);
  }

  function announce() {
    setStatus({ kind: 'ready' });
    log('duyuru: hazır penceresi');
    // Windows toast from an elevated app (requireAdministrator) is often swallowed
    // even when Notification.isSupported() is true, so the dialog is the real notice.
    // A toast is still tried as an extra, never as a substitute.
    if (Notification.isSupported()) {
      try {
        const note = new Notification({ title: APP_TITLE, body: UPDATE_NOTIFICATION });
        note.on('click', installNow);
        note.show();
        log('duyuru: bildirim de denendi');
      } catch (error) {
        log('duyuru: bildirim gösterilemedi', error);
      }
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
    }).catch(error => { log('duyuru: pencere açılamadı', error); });
  }

  function emit(name, ...args) {
    if (hook && typeof hook[name] === 'function') hook[name](...args);
  }

  autoUpdater.on('checking-for-update', () => {
    log('olay: checking-for-update');
    emit('checking');
    if (userCheck) setStatus({ kind: 'checking' });
  });
  autoUpdater.on('update-available', info => {
    log('olay: update-available', info && info.version);
    emit('available', info);
    lastDownloadPercent = -1;
    if (!hook) setStatus({ kind: 'downloading', percent: 0 });
  });
  autoUpdater.on('update-not-available', info => {
    log('olay: update-not-available', info && info.version);
    emit('notAvailable', info);
    if (userCheck) setStatus({ kind: 'uptodate' }, 8000);
    userCheck = false;
  });
  autoUpdater.on('download-progress', progress => {
    emit('progress', progress);
    const n = Math.min(100, Math.max(0, Math.floor(Number(progress && progress.percent) || 0)));
    if (n !== lastDownloadPercent) {
      lastDownloadPercent = n;
      if (!ready && !hook) setStatus({ kind: 'downloading', percent: n });
    }
  });
  autoUpdater.on('error', error => {
    log('olay: error', error);
    emit('error', error);
    if (!ready && !hook) setStatus({ kind: 'error', message: error && error.message }, 10000);
    userCheck = false;
  });
  autoUpdater.on('update-downloaded', info => {
    log('olay: update-downloaded', info && info.version);
    ready = true;
    readyVersion = info && info.version;
    if (hook && hook.downloaded) {
      hook.downloaded(info);
      return;
    }
    userCheck = false;
    announce();
  });

  function check(opts) {
    const fromUser = !!(opts && opts.fromUser);
    if (ready) {
      if (fromUser) announce();
      return Promise.resolve(null);
    }
    if (!app.isPackaged) {
      log(fromUser ? 'kullanıcı kontrolü (geliştirme, atlandı)' : 'arka plan kontrolü (geliştirme, atlandı)');
      if (fromUser) setStatus({ kind: 'uptodate' }, 8000);
      return Promise.resolve(null);
    }
    userCheck = fromUser;
    log(fromUser ? 'kullanıcı kontrolü' : 'arka plan kontrolü');
    if (fromUser) setStatus({ kind: 'checking' });
    return autoUpdater.checkForUpdates().catch(error => {
      log('kontrol hatası', error);
      if (fromUser) setStatus({ kind: 'error', message: error && error.message }, 10000);
      userCheck = false;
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
      let notes = [];
      let startedAt = 0;
      let paceTimer = null;
      let lastProgress = { percent: 0, transferred: 0, total: 0 };

      function finish(result, status) {
        if (settled) return;
        settled = true;
        clearTimeout(checkTimer);
        clearTimeout(stallTimer);
        clearInterval(paceTimer);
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

      function sendDownload(progress) {
        const real = Number(progress.percent) || 0;
        const paced = shownPercent(real, Date.now() - startedAt, LAUNCHER_MIN_DOWNLOAD_MS);
        send(Object.assign(downloadStatus(version, Object.assign({}, progress, { percent: paced })), { notes }));
        return paced;
      }

      hook = {
        checking() { send({ stage: 'checking', text: LAUNCHER_TEXT.checking }); },
        notAvailable() {
          finish('none', { stage: 'uptodate', text: LAUNCHER_TEXT.uptodate, percent: 100 });
        },
        available(info) {
          clearTimeout(checkTimer);
          version = (info && info.version) || '';
          notes = notesForVersion(version, info && info.releaseNotes);
          startedAt = Date.now();
          const size = info && Array.isArray(info.files) && info.files[0] && Number(info.files[0].size) > 0
            ? Number(info.files[0].size) : 0;
          lastProgress = { percent: 0, transferred: 0, total: size };
          sendDownload(lastProgress);
          armStall();
        },
        progress(progress) {
          armStall();
          lastProgress = progress;
          sendDownload(progress);
        },
        error() {
          finish('failed', { stage: 'failed', text: LAUNCHER_TEXT.failed });
        },
        downloaded() {
          if (settled) return;
          clearTimeout(stallTimer);
          settled = true;
          hook = null;
          const total = Number(lastProgress.total) > 0 ? Number(lastProgress.total) : 0;
          const done = Object.assign({}, lastProgress, { percent: 100, transferred: total || lastProgress.transferred });
          // Let the bar finish its paced run, then show "Kuruluyor…" before the installer opens.
          paceTimer = setInterval(() => {
            const shown = sendDownload(done);
            if (shown < 100) return;
            clearInterval(paceTimer);
            send({
              stage: 'installing',
              text: LAUNCHER_TEXT.installing,
              detail: 'Kurulum penceresi açılacak, lütfen bekleyin',
              notes
            });
            setTimeout(() => {
              try {
                installNow();
              } catch (error) {
                log('kurulum başlatılamadı', error);
              }
              resolve('installing');
            }, LAUNCHER_INSTALL_HOLD_MS);
          }, 100);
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
    menuLabel,
    barLabel,
    installNow
  };
}

module.exports = { setupUpdater };
