'use strict';

const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, screen, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const logic = require('./logic');
const { cssFor, modeLabel, isStripMode } = require('./chrome');
const { setupUpdater } = require('./updater');
const { createLauncher } = require('./launcher');

app.setName(logic.APP_TITLE);
app.setAppUserModelId('io.github.burakkbatkal.metin-zamanlayici');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Covered overlay windows otherwise have their timers frozen.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  const updater = setupUpdater({ app, getWindow: () => mainWindow });
  let mainWindow = null;
  let tray = null;
  let state = logic.defaultState();
  let recreating = false;
  let launcher = null;
  let aborted = false;
  let showingOffline = false;
  let siteMarker = null;
  let pollTimer = null;
  let saveTimer = null;
  let modeQueue = Promise.resolve();

  const statePath = () => path.join(app.getPath('userData'), 'window-state.json');
  const iconFile = () => path.join(__dirname, '..', 'assets', 'icon.png');

  function loadState() {
    try {
      state = logic.normalizeState(JSON.parse(fs.readFileSync(statePath(), 'utf8')));
    } catch {
      state = logic.defaultState();
    }
    const fromArg = logic.roomFromArgv(process.argv);
    if (fromArg) state.room = fromArg;
  }

  function saveState() {
    try {
      fs.mkdirSync(path.dirname(statePath()), { recursive: true });
      fs.writeFileSync(statePath(), JSON.stringify(state));
    } catch (error) {
      console.error('durum yazılamadı', error);
    }
  }

  function saveStateSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveState, 300);
  }

  function workAreas() {
    return screen.getAllDisplays().map(display => display.workArea);
  }

  function targetWorkArea() {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const box = mainWindow.getBounds();
      return screen.getDisplayNearestPoint({ x: box.x + 20, y: box.y + 20 }).workArea;
    }
    return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  }

  function computeBounds(snap) {
    const area = targetWorkArea();
    const saved = state.bounds[state.mode];
    const strip = isStripMode(state.mode);
    const short = saved && saved.height <= 180 && logic.isBoundsOnScreen(saved, workAreas());
    if (strip && (snap || !short)) {
      return logic.compactBounds(area, short ? saved : { width: saved && saved.width });
    }
    if (logic.isBoundsOnScreen(saved, workAreas())) return saved;
    return logic.defaultBounds(state.mode, area);
  }

  function windowMinSize() {
    if (isStripMode(state.mode)) return [640, 80];
    return [360, 240];
  }

  function chromePayload() {
    return {
      mode: state.mode,
      label: modeLabel(state.mode),
      css: cssFor(state.mode),
      opacity: state.opacity,
      alwaysOnTop: state.alwaysOnTop,
      clickThrough: state.mode === 'transparent' && state.clickThrough,
      barCollapsed: !!state.barCollapsed
    };
  }

  function sendChrome() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('mz-chrome', chromePayload());
  }

  function notify(body) {
    const { Notification } = require('electron');
    if (!Notification.isSupported()) return;
    new Notification({ title: logic.APP_TITLE, body }).show();
  }

  function applyChromeToWindow(snap) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const bounds = computeBounds(!!snap);
    // Lower the minimum before resizing, or a framed window's old minimum
    // (240px in Normal) clamps the compact strip.
    const [minW, minH] = windowMinSize();
    mainWindow.setMinimumSize(minW, minH);
    mainWindow.setBounds(bounds);
    state.bounds[state.mode] = bounds;
    mainWindow.setAlwaysOnTop(!!state.alwaysOnTop, 'screen-saver');
    mainWindow.setOpacity(state.mode === 'transparent' ? state.opacity : 1);
    const pass = state.mode === 'transparent' && state.clickThrough;
    mainWindow.setIgnoreMouseEvents(pass, { forward: true });
    mainWindow.setMaximizable(state.mode === 'normal');
    mainWindow.setFullScreenable(false);
    mainWindow.setMenuBarVisibility(state.mode === 'normal');
    mainWindow.autoHideMenuBar = state.mode !== 'normal';
  }

  function rememberBounds() {
    if (recreating || !mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized() || mainWindow.isMaximized()) return;
    const box = logic.finiteBounds(mainWindow.getBounds());
    if (!box) return;
    state.bounds[state.mode] = box;
    saveStateSoon();
  }

  function createWindow() {
    const framed = !logic.isFramelessMode(state.mode);
    const win = new BrowserWindow({
      show: false,
      frame: framed,
      thickFrame: true,
      backgroundColor: '#0b0907',
      title: logic.APP_TITLE,
      icon: iconFile(),
      autoHideMenuBar: state.mode !== 'normal',
      fullscreenable: false,
      minWidth: windowMinSize()[0],
      minHeight: windowMinSize()[1],
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required'
      }
    });
    win.__framed = framed;
    win.webContents.setBackgroundThrottling(false);
    win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
    win.on('resize', rememberBounds);
    win.on('move', rememberBounds);
    win.on('close', () => {
      if (!recreating) {
        rememberBounds();
        saveState();
      }
    });
    win.webContents.on('before-input-event', (event, input) => {
      if (handleInput(input)) event.preventDefault();
    });
    win.webContents.on('did-fail-load', (_event, code, _desc, url, isMainFrame) => {
      if (String(url).startsWith('file:')) return;
      if (logic.shouldShowOffline(code, isMainFrame)) showOffline();
    });
    win.webContents.on('did-finish-load', () => {
      const url = win.webContents.getURL();
      if (logic.isSiteUrl(url)) {
        showingOffline = false;
        const room = logic.roomFromUrl(url);
        if (room) state.room = room;
        saveStateSoon();
        unlockPage(win);
      }
      sendChrome();
    });
    win.webContents.on('page-title-updated', (_event, title) => {
      if (tray && title) tray.setToolTip(title);
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (event, url) => {
      if (logic.isSiteUrl(url)) return;
      if (url.startsWith('file:')) return;
      event.preventDefault();
      shell.openExternal(url);
    });
    win.webContents.on('will-redirect', (event, url) => {
      if (logic.isSiteUrl(url) || url.startsWith('file:')) return;
      event.preventDefault();
      shell.openExternal(url);
    });
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) win.show();
    });
    return win;
  }

  function unlockPage(win) {
    win.webContents.executeJavaScript(`
      (() => {
        try { if (Notification && Notification.permission === 'default') Notification.requestPermission(); } catch (e) {}
        try { document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); } catch (e) {}
      })();
    `).catch(() => {});
  }

  async function loadSite() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    showingOffline = false;
    const url = logic.buildSiteUrl(logic.SITE_URL, state.room);
    try {
      await mainWindow.loadURL(url, {
        extraHeaders: 'pragma: no-cache\ncache-control: no-cache\n'
      });
    } catch {
      showOffline();
    }
  }

  function showOffline() {
    if (!mainWindow || mainWindow.isDestroyed() || showingOffline) return;
    showingOffline = true;
    mainWindow.loadFile(path.join(__dirname, 'offline.html')).catch(() => {});
  }

  function reloadFromUser() {
    if (showingOffline) {
      loadSite();
      return;
    }
    if (!mainWindow || mainWindow.isDestroyed()) return;
    siteMarker = null;
    mainWindow.webContents.reloadIgnoringCache();
  }

  async function pageBusy() {
    if (!mainWindow || mainWindow.isDestroyed() || showingOffline) return false;
    try {
      return await mainWindow.webContents.executeJavaScript(`(() => {
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return true;
        if (document.querySelector('.modal.show')) return true;
        return false;
      })()`);
    } catch {
      return false;
    }
  }

  async function fetchMarker() {
    const { net } = require('electron');
    const response = await net.fetch(logic.probeUrl(logic.SITE_URL), {
      cache: 'no-store',
      headers: { 'cache-control': 'no-cache', pragma: 'no-cache', accept: 'text/html' },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error('site ' + response.status);
    return logic.contentMarker(Buffer.from(await response.arrayBuffer()));
  }

  async function pollSite() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    let marker;
    try {
      marker = await fetchMarker();
    } catch {
      return;
    }
    if (showingOffline) {
      siteMarker = marker;
      loadSite();
      return;
    }
    if (siteMarker == null) {
      siteMarker = marker;
      return;
    }
    if (marker === siteMarker) return;
    if (await pageBusy()) return;
    siteMarker = marker;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reloadIgnoringCache();
  }

  function wirePermissions() {
    const allow = permission => permission === 'notifications'
      || permission === 'media'
      || permission === 'fullscreen'
      || String(permission).includes('clipboard');
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(allow(permission));
    });
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allow(permission));
  }

  function handleInput(input) {
    if (!input || input.type !== 'keyDown') return false;
    const key = input.key;
    const ctrl = !!(input.control || input.meta);
    if (key === 'F5' || (ctrl && !input.alt && !input.shift && String(key).toLowerCase() === 'r')) {
      reloadFromUser();
      return true;
    }
    return false;
  }

  function reveal(focus) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (focus) {
      mainWindow.show();
      mainWindow.focus();
    } else {
      mainWindow.showInactive();
    }
  }

  async function ensureFrame(snap) {
    const framed = !logic.isFramelessMode(state.mode);
    const sameFrame = mainWindow && !mainWindow.isDestroyed() && !!mainWindow.__framed === framed;
    if (!sameFrame) {
      recreating = true;
      const old = mainWindow;
      mainWindow = createWindow();
      applyChromeToWindow(snap);
      if (old && !old.isDestroyed()) old.destroy();
      recreating = false;
      await loadSite();
    } else {
      applyChromeToWindow(snap);
    }
    sendChrome();
    updateMenus();
  }

  function setMode(mode, options) {
    const opts = options || {};
    if (!logic.MODES.some(item => item.id === mode)) return;
    modeQueue = modeQueue.then(() => applyMode(mode, opts)).catch(error => console.error(error));
  }

  async function applyMode(mode, opts) {
    const entering = state.mode !== mode;
    rememberBounds();
    state.mode = mode;
    const stripEnter = entering && isStripMode(mode);
    if (entering) {
      state.alwaysOnTop = logic.isOverlayMode(mode);
      if (mode !== 'transparent') state.clickThrough = false;
    }
    if (stripEnter) state.barCollapsed = true;
    saveState();
    await ensureFrame(!!opts.snap || stripEnter);
    if (opts.reveal === 'focus') reveal(true);
    else if (opts.reveal === 'inactive') reveal(false);
  }

  function toggleAlwaysOnTop() {
    state.alwaysOnTop = !state.alwaysOnTop;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(state.alwaysOnTop, 'screen-saver');
    }
    saveState();
    sendChrome();
    updateMenus();
  }

  function applyOpacity(value) {
    state.opacity = logic.clampOpacity(value);
    if (state.mode === 'transparent' && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(state.opacity);
    }
    saveStateSoon();
    sendChrome();
  }

  function bumpOpacity(delta) {
    if (state.mode !== 'transparent') return;
    applyOpacity(logic.stepOpacity(state.opacity, delta));
  }

  function toggleClickThrough() {
    if (state.mode !== 'transparent') {
      notify('Tıklama geçişi yalnızca Yarı saydam görünümde');
      return;
    }
    state.clickThrough = !state.clickThrough;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setIgnoreMouseEvents(state.clickThrough, { forward: true });
    }
    saveState();
    notify(state.clickThrough
      ? 'Tıklama geçişi açık. Kapatmak için tepsi simgesine sağ tıklayın'
      : 'Tıklama geçişi kapalı');
    sendChrome();
    updateMenus();
  }

  function setBarCollapsed(collapsed) {
    state.barCollapsed = !!collapsed;
    saveState();
    sendChrome();
  }

  function fitStrip(contentHeight) {
    if (!isStripMode(state.mode) || !mainWindow || mainWindow.isDestroyed()) return;
    const measured = Math.round(Number(contentHeight));
    if (!Number.isFinite(measured) || measured < 48) return;
    const contentH = Math.min(170, Math.max(72, measured));
    const bounds = mainWindow.getBounds();
    const content = mainWindow.getContentSize();
    const frameExtra = Math.max(0, bounds.height - content[1]);
    const height = contentH + frameExtra;
    if (Math.abs(bounds.height - height) < 3) return;
    const area = targetWorkArea();
    const x = state.mode === 'compact' ? area.x + area.width - bounds.width : bounds.x;
    const y = state.mode === 'compact' ? area.y : bounds.y;
    const next = { x, y, width: bounds.width, height };
    mainWindow.setBounds(next);
    state.bounds[state.mode] = next;
    saveStateSoon();
  }

  async function changeRoom() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const current = state.room || 'genel';
    let entered;
    try {
      entered = await mainWindow.webContents.executeJavaScript(
        `prompt('Oda kodu (boş = genel)', ${JSON.stringify(current)})`
      );
    } catch {
      return;
    }
    if (entered == null) return;
    state.room = logic.sanitizeRoom(entered) || 'genel';
    saveState();
    siteMarker = null;
    await loadSite();
  }

  function viewMenuItems() {
    return logic.MODES.map(mode => ({
      label: mode.label,
      type: 'radio',
      checked: state.mode === mode.id,
      click: () => setMode(mode.id, { snap: true, reveal: 'inactive' })
    }));
  }

  function buildMenu() {
    const quitLabel = updater.isReady() ? 'Yeniden başlat ve güncelle' : 'Çıkış';
    return Menu.buildFromTemplate([
      {
        label: 'Dosya',
        submenu: [
          { label: 'Yeniden yükle\tF5', click: () => reloadFromUser() },
          { label: 'Oda değiştir…', click: () => changeRoom() },
          { type: 'separator' },
          {
            label: quitLabel,
            click: () => {
              if (updater.isReady()) updater.installNow();
              else app.quit();
            }
          }
        ]
      },
      {
        label: 'Görünüm',
        submenu: [
          ...viewMenuItems(),
          { type: 'separator' },
          {
            label: 'Her zaman üstte',
            type: 'checkbox',
            checked: !!state.alwaysOnTop,
            click: () => toggleAlwaysOnTop()
          },
          {
            label: 'Tıklama geçişi',
            type: 'checkbox',
            checked: state.mode === 'transparent' && !!state.clickThrough,
            click: () => toggleClickThrough()
          },
          { label: 'Opaklığı artır', click: () => bumpOpacity(0.05) },
          { label: 'Opaklığı azalt', click: () => bumpOpacity(-0.05) }
        ]
      },
      {
        label: 'Yardım',
        submenu: [
          {
            label: 'Güncellemeyi denetle',
            click: () => updater.check()
          },
          {
            label: 'Hakkında',
            click: () => dialog.showMessageBox({
              type: 'info',
              title: logic.APP_TITLE,
              message: logic.APP_TITLE,
              detail: [
                'Masaüstü ' + app.getVersion(),
                logic.SITE_URL,
                '',
                'Görünüm pencerenin üstündeki şeritten seçilir:',
                'Normal, Kompakt şerit, Çerçevesiz mini, Yarı saydam.',
                'Aynı seçenekler Görünüm menüsünde ve tepsi simgesindedir.',
                'Tıklama geçişi açıkken pencere tıklanamaz;',
                'kapatmak için tepsi simgesine sağ tıklayın.'
              ].join('\n')
            })
          }
        ]
      }
    ]);
  }

  function updateMenus() {
    const menu = buildMenu();
    Menu.setApplicationMenu(menu);
    if (!tray) return;
    const quitLabel = updater.isReady() ? 'Yeniden başlat ve güncelle' : 'Çıkış';
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: logic.APP_TITLE, enabled: false },
      { label: 'Göster', click: () => reveal(true) },
      { type: 'separator' },
      { label: 'Görünüm', submenu: viewMenuItems() },
      {
        label: 'Her zaman üstte',
        type: 'checkbox',
        checked: !!state.alwaysOnTop,
        click: () => toggleAlwaysOnTop()
      },
      {
        label: state.clickThrough ? 'Tıklama geçişini kapat' : 'Tıklama geçişi',
        type: 'checkbox',
        checked: state.mode === 'transparent' && !!state.clickThrough,
        click: () => toggleClickThrough()
      },
      { label: 'Opaklığı artır', click: () => bumpOpacity(0.05) },
      { label: 'Opaklığı azalt', click: () => bumpOpacity(-0.05) },
      { type: 'separator' },
      { label: 'Yeniden yükle', click: () => reloadFromUser() },
      { label: 'Güncellemeyi denetle', click: () => updater.check() },
      { type: 'separator' },
      {
        label: quitLabel,
        click: () => {
          if (updater.isReady()) updater.installNow();
          else app.quit();
        }
      }
    ]));
  }

  function createTray() {
    try {
      const image = nativeImage.createFromPath(iconFile());
      const sized = image.isEmpty() ? image : image.resize({ width: 32, height: 32 });
      tray = new Tray(sized);
      tray.setToolTip(logic.APP_TITLE);
      tray.on('click', () => reveal(true));
    } catch (error) {
      console.error('tepsi oluşturulamadı', error);
      tray = null;
    }
    updateMenus();
  }

  ipcMain.on('mz-hello', event => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return;
    event.sender.send('mz-chrome', chromePayload());
  });
  ipcMain.on('mz-room', (_event, room) => {
    const clean = logic.sanitizeRoom(room);
    if (!clean || clean === state.room) return;
    state.room = clean;
    saveStateSoon();
  });
  ipcMain.on('mz-retry', () => loadSite());
  ipcMain.on('mz-ui', (_event, msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'mode') setMode(msg.mode, { snap: true });
    else if (msg.type === 'top') toggleAlwaysOnTop();
    else if (msg.type === 'reload') reloadFromUser();
    else if (msg.type === 'click') toggleClickThrough();
    else if (msg.type === 'opacity') applyOpacity(msg.value);
    else if (msg.type === 'collapse') setBarCollapsed(true);
    else if (msg.type === 'expand') setBarCollapsed(false);
    else if (msg.type === 'fit') fitStrip(msg.height);
    else if (!mainWindow || mainWindow.isDestroyed()) return;
    else if (msg.type === 'minimize') mainWindow.minimize();
    else if (msg.type === 'close') mainWindow.close();
  });

  app.on('second-instance', (_event, argv) => {
    const room = logic.roomFromArgv(argv);
    if (room && room !== state.room) {
      state.room = room;
      saveState();
      siteMarker = null;
      loadSite();
    }
    if (launcher) launcher.focus();
    reveal(true);
  });

  app.on('window-all-closed', () => {
    if (!recreating && !launcher) app.quit();
  });

  app.on('before-quit', () => {
    clearInterval(pollTimer);
  });

  app.on('will-quit', () => {
    if (tray) tray.destroy();
  });

  function runLauncher() {
    launcher = createLauncher({
      version: app.getVersion(),
      iconFile: iconFile(),
      onUserClose: () => {
        updater.log('başlatıcı kullanıcı tarafından kapatıldı');
        aborted = true;
        launcher = null;
        app.quit();
      }
    });
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    return launcher.loaded.then(async () => {
      const result = await updater.runStartup(status => {
        if (launcher) launcher.update(status);
      });
      if (result === 'installing') {
        // quitAndInstall is already running; only fall through if it failed to quit.
        await pause(20000);
        if (!aborted && launcher) launcher.update({ stage: 'failed', text: 'Güncelleme kurulamadı' });
        await pause(1500);
      } else if (result === 'none') {
        await pause(900);
      } else {
        await pause(1800);
      }
    }).catch(error => {
      updater.log('başlatıcı hatası', error);
    });
  }

  function closeLauncher() {
    if (!launcher) return;
    const old = launcher;
    launcher = null;
    old.close();
  }

  app.whenReady().then(async () => {
    loadState();
    if (isStripMode(state.mode)) state.barCollapsed = true;
    wirePermissions();
    await runLauncher();
    if (aborted) return;
    if (launcher) launcher.update({ stage: 'starting', text: logic.LAUNCHER_TEXT.starting });
    try { await session.defaultSession.clearCache(); } catch { /* fresh cache is best-effort */ }
    mainWindow = createWindow();
    applyChromeToWindow();
    createTray();
    updateMenus();
    closeLauncher();
    await loadSite();
    if (state.mode === 'transparent' && state.clickThrough) {
      notify('Tıklama geçişi açık. Kapatmak için tepsi simgesine sağ tıklayın');
    }
    updater.start();
    pollTimer = setInterval(pollSite, logic.POLL_MS);
    setTimeout(pollSite, 5000);
  });
}
