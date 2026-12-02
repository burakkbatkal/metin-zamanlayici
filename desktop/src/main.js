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
// Site time boxes are <input type="time">, which follow Chromium's locale.
// tr-TR is a 24-hour locale, so they always show 14:05:30, never AM/PM.
// The site's own hms() already uses getHours() (0-23); this only affects the inputs.
app.commandLine.appendSwitch('lang', 'tr-TR');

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
  let typing = false;
  let miniHover = false;
  let miniDrag = null;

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
    if (state.mode === 'mini') {
      return logic.miniBounds(area, saved, workAreas(), !!snap);
    }
    if (isStripMode(state.mode)) {
      // Keeps the player's own position; snaps to the top-right only on request.
      return logic.stripBounds(area, saved, workAreas(), !!snap);
    }
    if (logic.isBoundsOnScreen(saved, workAreas())) return saved;
    return logic.defaultBounds(state.mode, area);
  }

  function windowMinSize() {
    if (state.mode === 'mini') return [160, 60];
    if (isStripMode(state.mode)) return [640, 80];
    return [360, 240];
  }

  function chromePayload() {
    return {
      mode: state.mode,
      label: modeLabel(state.mode),
      css: cssFor(state.mode),
      opacity: logic.modeOpacity(state),
      alwaysOnTop: state.alwaysOnTop,
      clickThrough: logic.wantsClickThrough(state),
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
    mainWindow.setOpacity(logic.modeOpacity(state));
    applyMouse();
    mainWindow.setMaximizable(state.mode === 'normal');
    mainWindow.setFullScreenable(false);
    mainWindow.setMenuBarVisibility(state.mode === 'normal');
    mainWindow.autoHideMenuBar = state.mode !== 'normal';
  }

  /** Click-through: forward:true keeps mouse-move events flowing so the mini handle can wake the window. */
  function applyMouse() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setIgnoreMouseEvents(logic.ignoreMouse(state, miniHover, !!miniDrag), { forward: true });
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
    const kind = logic.windowKind(state.mode);
    const mini = kind === 'mini';
    const win = new BrowserWindow({
      show: false,
      frame: framed,
      // Mini sıra: truly see-through, no shadow, off the taskbar, never steals focus from the game.
      transparent: mini,
      hasShadow: !mini,
      resizable: !mini,
      skipTaskbar: mini,
      focusable: !mini,
      thickFrame: !mini,
      backgroundColor: mini ? '#00000000' : '#0b0907',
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
    win.__kind = kind;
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
    win.webContents.on('did-start-navigation', () => { typing = false; });
    win.on('blur', () => { typing = false; });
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
    // 0-3 switch the view, only while the window has focus and nothing is being typed.
    const shortcut = logic.digitShortcut(input, typing);
    if (shortcut) {
      if (shortcut.id !== state.mode) setMode(shortcut.id, { reveal: 'focus' });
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
    const sameFrame = mainWindow && !mainWindow.isDestroyed() && mainWindow.__kind === logic.windowKind(state.mode);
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
    miniHover = false;
    miniDrag = null;
    state.mode = mode;
    const stripEnter = entering && isStripMode(mode);
    if (entering) {
      state.alwaysOnTop = logic.isOverlayMode(mode);
      if (mode !== 'transparent') state.clickThrough = false;
    }
    // Entering a strip folds the top bar away; the choice is saved and kept across launches.
    if (stripEnter) state.barCollapsed = true;
    saveState();
    await ensureFrame(!!opts.snap);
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
    const field = logic.opacityField(state.mode);
    if (!field) return;
    state[field] = logic.clampOpacity(value);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(logic.modeOpacity(state));
    }
    saveStateSoon();
    sendChrome();
  }

  function bumpOpacity(delta) {
    const field = logic.opacityField(state.mode);
    if (!field) return;
    applyOpacity(logic.stepOpacity(logic.modeOpacity(state), delta));
  }

  function toggleClickThrough() {
    if (state.mode === 'mini') {
      state.miniClickThrough = state.miniClickThrough === false;
      applyMouse();
      saveState();
      notify(state.miniClickThrough
        ? 'Tıklama geçirsin açık. Sürükleme tutamağına gelince tıklanabilir'
        : 'Tıklama geçirsin kapalı');
      sendChrome();
      updateMenus();
      return;
    }
    if (state.mode !== 'transparent') {
      notify('Tıklama geçişi yalnızca Yarı saydam ve Mini sıra görünümünde');
      return;
    }
    state.clickThrough = !state.clickThrough;
    applyMouse();
    saveState();
    notify(state.clickThrough
      ? 'Tıklama geçişi açık. Kapatmak için tepsi simgesine sağ tıklayın'
      : 'Tıklama geçişi kapalı');
    sendChrome();
    updateMenus();
  }

  function startMiniDrag() {
    if (state.mode !== 'mini' || !mainWindow || mainWindow.isDestroyed()) return;
    stopMiniDrag(false);
    const from = screen.getCursorScreenPoint();
    const start = mainWindow.getBounds();
    miniDrag = { from, start, startedAt: Date.now(), timer: null };
    applyMouse();
    miniDrag.timer = setInterval(() => {
      if (!miniDrag || !mainWindow || mainWindow.isDestroyed()) return stopMiniDrag(true);
      // Failsafe if the mouse-up never reaches the page.
      if (Date.now() - miniDrag.startedAt > 15000) return stopMiniDrag(true);
      const to = screen.getCursorScreenPoint();
      const area = screen.getDisplayNearestPoint(to).workArea;
      mainWindow.setBounds(logic.clampIntoArea(logic.dragBounds(miniDrag.start, miniDrag.from, to), area));
    }, 16);
  }

  function stopMiniDrag(save) {
    if (!miniDrag) return;
    clearInterval(miniDrag.timer);
    miniDrag = null;
    if (save !== false) rememberBounds();
    saveStateSoon();
    applyMouse();
  }

  function setBarCollapsed(collapsed) {
    state.barCollapsed = !!collapsed;
    saveState();
    sendChrome();
  }

  function fitStrip(contentHeight) {
    if (!(isStripMode(state.mode) || state.mode === 'mini') || !mainWindow || mainWindow.isDestroyed()) return;
    if (miniDrag) return;
    const bounds = mainWindow.getBounds();
    const content = mainWindow.getContentSize();
    const frameExtra = Math.max(0, bounds.height - content[1]);
    const next = logic.fitBounds(bounds, contentHeight, frameExtra, targetWorkArea());
    if (!next || Math.abs(bounds.height - next.height) < 3) return;
    // Height only: x and y stay where the player put the strip.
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
    const items = logic.MODES.map(mode => ({
      label: mode.label + '\t' + mode.key,
      type: 'radio',
      checked: state.mode === mode.id,
      click: () => setMode(mode.id, { reveal: 'inactive' })
    }));
    items.push({ type: 'separator' });
    items.push({
      label: 'Şeridi sağ üste al',
      enabled: isStripMode(state.mode),
      click: () => setMode(state.mode, { snap: true, reveal: 'inactive' })
    });
    items.push({
      label: 'Mini sırayı sol alta al',
      enabled: state.mode === 'mini',
      click: () => setMode('mini', { snap: true, reveal: 'inactive' })
    });
    return items;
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
            label: state.mode === 'mini' ? 'Tıklama geçirsin' : 'Tıklama geçişi',
            type: 'checkbox',
            checked: logic.wantsClickThrough(state),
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
                'Normal, Kompakt şerit, Çerçevesiz mini, Yarı saydam, Mini sıra.',
                'Mini sıra: oyunun üstünde küçük, yarı saydam CH sırası; tutamaktan sürüklenir.',
                'Sayfada yazı yazmıyorken 0, 1, 2, 3, 4 tuşları da görünümü değiştirir.',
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
        label: state.mode === 'mini'
          ? 'Tıklama geçirsin'
          : (state.clickThrough ? 'Tıklama geçişini kapat' : 'Tıklama geçişi'),
        type: 'checkbox',
        checked: logic.wantsClickThrough(state),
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
    if (msg.type === 'mode') setMode(msg.mode, {});
    else if (msg.type === 'typing') typing = !!msg.value;
    else if (msg.type === 'mini-hover') { miniHover = state.mode === 'mini' && !!msg.over; applyMouse(); }
    else if (msg.type === 'mini-drag') { if (msg.phase === 'start') startMiniDrag(); else stopMiniDrag(true); }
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
