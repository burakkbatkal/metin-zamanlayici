'use strict';

const { app, BrowserWindow, Menu, Tray, dialog, globalShortcut, ipcMain, nativeImage, screen, session, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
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
  let panelWin = null;
  let panelHover = false;
  let panelDrag = null;
  let lastRows = [];
  let inGame = false;
  let gameTimer = null;
  let gameChecking = false;
  let ciktiFailed = [];
  let ciktiRetryTimer = null;
  let ciktiWarned = false;
  let gameForeground = false;
  let fgChild = null;
  let fgBuf = '';
  let fgRestartTimer = null;
  let quitting = false;
  const ciktiGate = logic.createCiktiGate(logic.CIKTI_DEBOUNCE_MS);

  const statePath = () => path.join(app.getPath('userData'), 'window-state.json');
  // Packaged: Resources/assets (extraResources). Development: desktop/assets.
  const assetFile = name => logic.assetFile(process.resourcesPath, app.isPackaged, __dirname, name);
  const iconFile = () => assetFile('icon.png');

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
    if (isStripMode(state.mode)) {
      // Keeps the player's own position; snaps to the top-right only on request.
      return logic.stripBounds(area, saved, workAreas(), !!snap);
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
      opacity: logic.modeOpacity(state),
      alwaysOnTop: state.alwaysOnTop,
      clickThrough: logic.wantsClickThrough(state),
      barCollapsed: !!state.barCollapsed,
      panelOpen: !!state.panelOpen,
      inGame,
      playerName: playerName()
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

  function applyMouse() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setIgnoreMouseEvents(logic.wantsClickThrough(state), { forward: true });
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
    win.on('closed', () => {
      // Closing the main window ends the app, so the panel goes with it
      // (a window swap for a different view is not a close).
      if (win === mainWindow && !recreating) closePanelWindow();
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
    // 0-3 switch the view, 4 turns the Sıra paneli on or off. Only while the window
    // has focus and nothing is being typed.
    const action = logic.digitAction(input, typing);
    if (action && action.kind === 'panel') {
      togglePanelOpen();
      return true;
    }
    if (action && action.kind === 'mode') {
      if (action.mode.id !== state.mode) setMode(action.mode.id, { reveal: 'focus' });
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
    if (state.mode !== 'transparent') {
      notify('Tıklama geçişi yalnızca Yarı saydam görünümde');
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

  // ---- Sıra paneli: a second small window; the main window keeps its view and controls ----

  function applyPanelMouse() {
    if (!panelWin || panelWin.isDestroyed()) return;
    panelWin.setIgnoreMouseEvents(logic.panelIgnoreMouse(state, panelHover, !!panelDrag), { forward: true });
  }

  function panelArea() {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const box = mainWindow.getBounds();
      return screen.getDisplayNearestPoint({ x: box.x + 20, y: box.y + 20 }).workArea;
    }
    return screen.getPrimaryDisplay().workArea;
  }

  function createPanelWindow() {
    if (panelWin && !panelWin.isDestroyed()) return;
    const bounds = logic.panelBounds(panelArea(), state.bounds.panel, workAreas(), false);
    const win = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      thickFrame: false,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      title: 'Metin Sırası',
      icon: iconFile(),
      webPreferences: {
        preload: path.join(__dirname, 'panel-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false
      }
    });
    panelWin = win;
    win.setMenuBarVisibility(false);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.on('move', rememberPanelBounds);
    win.on('closed', () => {
      if (panelWin === win) panelWin = null;
      stopPanelDrag(false);
      panelHover = false;
      // Not a state change: a user close goes through setPanelOpen(false) first, and
      // quitting keeps panelOpen so the panel comes back on the next launch.
      updateMenus();
      sendChrome();
    });
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      win.showInactive();
      applyPanelMouse();
      sendRowsToPanel();
    });
    win.loadFile(path.join(__dirname, 'panel.html')).catch(error => console.error('panel yüklenemedi', error));
  }

  function closePanelWindow() {
    stopPanelDrag(false);
    if (panelWin && !panelWin.isDestroyed()) panelWin.destroy();
    panelWin = null;
  }

  function rememberPanelBounds() {
    if (!panelWin || panelWin.isDestroyed()) return;
    const box = logic.finiteBounds(panelWin.getBounds());
    if (!box) return;
    state.bounds.panel = box;
    saveStateSoon();
  }

  function sendRowsToPanel() {
    if (!panelWin || panelWin.isDestroyed() || panelWin.webContents.isLoading()) return;
    panelWin.webContents.send('mz-panel-rows', { rows: lastRows, badges: logic.panelBadges(lastRows) });
    panelWin.webContents.send('mz-panel-style', { alpha: state.panelOpacity, testRoom: logic.isTestRoom(state.room) });
    panelWin.webContents.send('mz-panel-warn', logic.ciktiWarningIf(gameForeground, state.panelOpen, ciktiFailed));
    panelWin.setTitle(logic.isTestRoom(state.room) ? logic.TEST_ROOM_LABEL : 'Metin Sırası');
  }

  function syncPanel() {
    if (state.panelOpen) createPanelWindow();
    else closePanelWindow();
    sendChrome();
    updateMenus();
  }

  function setPanelOpen(open) {
    state.panelOpen = !!open;
    saveState();
    // Keys must drop the moment the panel closes (e.g. trading on a second client).
    syncCikti();
    syncPanel();
  }

  function togglePanelOpen() {
    setPanelOpen(logic.togglePanel(state).panelOpen);
  }

  function togglePanelClickThrough() {
    state.panelClickThrough = state.panelClickThrough === false;
    saveState();
    applyPanelMouse();
    updateMenus();
  }

  function setPanelOpacity(value) {
    state.panelOpacity = logic.normalizePanelOpacity(value);
    saveState();
    sendRowsToPanel();
    updateMenus();
  }

  function snapPanel() {
    if (!panelWin || panelWin.isDestroyed()) return;
    const bounds = logic.panelBounds(panelArea(), state.bounds.panel, workAreas(), true);
    panelWin.setBounds(bounds);
    state.bounds.panel = bounds;
    saveState();
  }

  function startPanelDrag() {
    if (!panelWin || panelWin.isDestroyed()) return;
    stopPanelDrag(false);
    const from = screen.getCursorScreenPoint();
    const start = panelWin.getBounds();
    panelDrag = { from, start, startedAt: Date.now(), timer: null };
    applyPanelMouse();
    panelDrag.timer = setInterval(() => {
      if (!panelDrag || !panelWin || panelWin.isDestroyed()) return stopPanelDrag(true);
      // Failsafe if the mouse-up never reaches the page.
      if (Date.now() - panelDrag.startedAt > 15000) return stopPanelDrag(true);
      const to = screen.getCursorScreenPoint();
      const area = screen.getDisplayNearestPoint(to).workArea;
      panelWin.setBounds(logic.clampIntoArea(logic.dragBounds(panelDrag.start, panelDrag.from, to), area));
    }, 16);
  }

  function stopPanelDrag(save) {
    if (!panelDrag) return;
    clearInterval(panelDrag.timer);
    panelDrag = null;
    if (save !== false) rememberPanelBounds();
    applyPanelMouse();
  }

  function fitPanel(contentHeight) {
    if (!panelWin || panelWin.isDestroyed() || panelDrag) return;
    const bounds = panelWin.getBounds();
    const next = logic.fitBounds(bounds, contentHeight, 0, screen.getDisplayNearestPoint({ x: bounds.x + 20, y: bounds.y + 20 }).workArea);
    if (!next || Math.abs(bounds.height - next.height) < 2) return;
    panelWin.setBounds(next);
    state.bounds.panel = next;
    saveStateSoon();
  }

  function setBarCollapsed(collapsed) {
    state.barCollapsed = !!collapsed;
    saveState();
    sendChrome();
  }

  function fitStrip(contentHeight) {
    if (!isStripMode(state.mode) || !mainWindow || mainWindow.isDestroyed()) return;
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

  /**
   * Small text question in its own window (Electron has no window.prompt).
   * Resolves with the text, or null when cancelled or closed.
   */
  function askText({ title, label, value, hint }) {
    return new Promise(resolve => {
      const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const win = new BrowserWindow({
        width: 380,
        height: 190,
        parent,
        modal: !!parent,
        show: false,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        backgroundColor: '#0b0907',
        title,
        icon: iconFile(),
        webPreferences: {
          preload: path.join(__dirname, 'ask-preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          spellcheck: false
        }
      });
      let done = false;
      const finish = answer => {
        if (done) return;
        done = true;
        ipcMain.removeListener('mz-ask-answer', onAnswer);
        resolve(answer);
        if (!win.isDestroyed()) win.destroy();
      };
      const onAnswer = (event, answer) => {
        if (win.isDestroyed() || event.sender !== win.webContents) return;
        finish(answer == null ? null : String(answer));
      };
      ipcMain.on('mz-ask-answer', onAnswer);
      win.on('closed', () => finish(null));
      win.webContents.on('will-navigate', event => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.setAlwaysOnTop(true, 'screen-saver');
      win.loadFile(path.join(__dirname, 'ask.html')).then(() => {
        if (win.isDestroyed()) return;
        win.webContents.send('mz-ask-init', { title, label, value: value || '', hint: hint || '' });
        win.show();
        win.focus();
      }).catch(() => finish(null));
    });
  }

  function applyTrayTooltip() {
    if (!tray) return;
    tray.setToolTip(logic.trayTooltip(state.room, logic.ciktiWarningIf(gameForeground, state.panelOpen, ciktiFailed)));
  }

  function applyRoomChrome() {
    applyTrayTooltip();
    sendRowsToPanel();
    updateMenus();
  }

  /** Load a room URL. 'test' is the sandbox; off goes to genel. Does not write interval or genel data. */
  function setRoom(room) {
    const clean = logic.sanitizeRoom(room) || logic.MAIN_ROOM;
    if (clean === (logic.sanitizeRoom(state.room) || logic.MAIN_ROOM)) {
      applyRoomChrome();
      return Promise.resolve();
    }
    state.room = clean;
    saveState();
    siteMarker = null;
    applyRoomChrome();
    return loadSite() || Promise.resolve();
  }

  function setTestRoom(on) {
    return setRoom(logic.roomForToggle(on));
  }

  function testRoomMenuItem() {
    return {
      label: 'Deneme odası (test)',
      type: 'checkbox',
      checked: logic.isTestRoom(state.room),
      click: item => { setTestRoom(!!item.checked); }
    };
  }

  async function changeRoom() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const entered = await askText({
      title: 'Oda değiştir',
      label: 'Oda kodu',
      value: state.room || logic.MAIN_ROOM,
      hint: 'Boş bırakırsan genel oda açılır'
    });
    if (entered == null) return;
    await setRoom(logic.sanitizeRoom(entered) || logic.MAIN_ROOM);
  }

  // ---- Oyundayım: the game is found by its window title only (no memory, packets or injection) ----

  function playerName() {
    if (state.playerName) return state.playerName;
    try {
      return logic.sanitizeName(os.userInfo().username) || 'Oyuncu';
    } catch {
      return 'Oyuncu';
    }
  }

  async function changePlayerName() {
    const entered = await askText({
      title: 'Oyuncu adı',
      label: 'Sitede "🎮 … oyunda" yazısında görünecek ad',
      value: playerName(),
      hint: 'En çok 20 harf'
    });
    if (entered == null) return;
    state.playerName = logic.sanitizeName(entered);
    saveState();
    sendChrome();
  }

  function runFile(file, args) {
    return new Promise(resolve => {
      execFile(file, args, { windowsHide: true, timeout: 10000, encoding: 'latin1', maxBuffer: 4 * 1024 * 1024 },
        (error, stdout) => resolve(error ? null : String(stdout || '')));
    });
  }

  /** Top-level window titles via tasklist (PowerShell as a fallback). Windows only. */
  async function detectGame() {
    if (process.platform !== 'win32') return false;
    const list = await runFile('tasklist.exe', ['/v', '/fo', 'csv', '/nh']);
    if (list != null) return logic.tasklistHasGame(list);
    const ps = await runFile('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.MainWindowTitle }"
    ]);
    if (ps == null) return false;
    return ps.split(/\r?\n/).some(logic.isGameTitle);
  }

  async function pollGame() {
    if (gameChecking) return;
    gameChecking = true;
    try {
      const now = await detectGame();
      if (now !== inGame) {
        inGame = now;
        updater.log('oyun penceresi', now ? 'açık' : 'kapalı');
        sendChrome();
        updateMenus();
      }
    } finally {
      gameChecking = false;
    }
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
    return items;
  }

  // ---- Çıktı kısayolları (1.5.1): üst sıra 6/7/8/9 = CH1..CH4 ----
  // Yalnızca sıra paneli açıkken ve HardMt2 ön plandayken kayıtlı. Başlık, kalıcı
  // bir PowerShell ile okunur (GetForegroundWindow + GetWindowText). Oyundan başka bir şey okunmaz.
  async function onCiktiKey(key) {
    const channel = logic.ciktiChannel(key);
    if (!channel) return;
    if (!ciktiGate.press(channel, Date.now())) return; // 3 sn içinde ikinci basış
    let done = false;
    if (mainWindow && !mainWindow.isDestroyed() && !showingOffline) {
      try {
        done = (await mainWindow.webContents.executeJavaScript(logic.ciktiScript(channel))) === true;
      } catch {
        done = false;
      }
    }
    if (!done) {
      ciktiGate.release(channel);
      notify('CH' + channel + ' işaretlenemedi: site açık değil');
      return;
    }
    if (panelWin && !panelWin.isDestroyed() && !panelWin.webContents.isLoading()) {
      panelWin.webContents.send('mz-panel-flash', channel);
    }
  }

  function applyCiktiUi() {
    const warn = logic.ciktiWarningIf(gameForeground, state.panelOpen, ciktiFailed);
    applyTrayTooltip();
    if (panelWin && !panelWin.isDestroyed() && !panelWin.webContents.isLoading()) {
      panelWin.webContents.send('mz-panel-warn', warn);
    }
    updateMenus();
  }

  function registerCikti() {
    if (!logic.ciktiActive(gameForeground, state.panelOpen)) return;
    const failed = [];
    for (const key of logic.ciktiKeys()) {
      if (globalShortcut.isRegistered(key)) continue;
      let ok = false;
      try {
        ok = globalShortcut.register(key, () => { onCiktiKey(key); });
      } catch {
        ok = false;
      }
      if (!ok) failed.push(key);
    }
    const changed = failed.join() !== ciktiFailed.join();
    ciktiFailed = failed;
    // Warn only when the keys should be bound (panel open + game in front) and this attempt failed.
    if (failed.length && logic.ciktiActive(gameForeground, state.panelOpen) && !ciktiWarned) {
      ciktiWarned = true;
      notify(logic.ciktiWarning(failed));
    }
    if (!failed.length) ciktiWarned = false;
    if (changed) applyCiktiUi();
  }

  function unregisterCikti() {
    for (const key of logic.ciktiKeys()) {
      try { if (globalShortcut.isRegistered(key)) globalShortcut.unregister(key); } catch { /* ignore */ }
    }
    const had = ciktiFailed.length || ciktiWarned;
    ciktiFailed = [];
    ciktiWarned = false;
    if (had) applyCiktiUi();
    else applyTrayTooltip();
  }

  function syncCikti() {
    if (logic.ciktiActive(gameForeground, state.panelOpen)) registerCikti();
    else unregisterCikti();
  }

  function onForegroundTitle(title) {
    const next = logic.isGameTitle(title);
    if (next === gameForeground) return;
    gameForeground = next;
    syncCikti();
  }

  function startForegroundWatch() {
    if (process.platform !== 'win32' || quitting || fgChild) return;
    fgBuf = '';
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass',
      '-Command', logic.FOREGROUND_WATCH_PS
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    fgChild = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      fgBuf += chunk;
      let nl;
      while ((nl = fgBuf.indexOf('\n')) >= 0) {
        const line = fgBuf.slice(0, nl);
        fgBuf = fgBuf.slice(nl + 1);
        onForegroundTitle(logic.parseForegroundLine(line));
      }
    });
    const onEnd = () => {
      if (fgChild !== child) return;
      fgChild = null;
      if (gameForeground) {
        gameForeground = false;
        unregisterCikti();
      }
      if (quitting) return;
      clearTimeout(fgRestartTimer);
      fgRestartTimer = setTimeout(startForegroundWatch, 2000);
    };
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      const text = String(chunk).trim();
      if (text) updater.log('ön plan izleyici', text.slice(0, 200));
    });
    child.on('error', onEnd);
    child.on('exit', onEnd);
  }

  function stopForegroundWatch() {
    quitting = true;
    clearTimeout(fgRestartTimer);
    fgRestartTimer = null;
    const child = fgChild;
    fgChild = null;
    if (child) {
      try { child.kill(); } catch { /* ignore */ }
    }
  }

  function startCikti() {
    startForegroundWatch();
    // Another app may let go of a key later; retry only while the game is in front.
    ciktiRetryTimer = setInterval(() => { if (logic.ciktiActive(gameForeground, state.panelOpen) && ciktiFailed.length) registerCikti(); }, 60000);
  }

  function ciktiMenuItems() {
    const warn = logic.ciktiWarningIf(gameForeground, state.panelOpen, ciktiFailed);
    return [
      { label: 'Panel açıkken 6 7 8 9 = CH1–CH4', enabled: false },
      ...(warn ? [{ label: warn, enabled: false }] : [])
    ];
  }

  function panelToggleLabel() {
    return state.panelOpen ? 'Sıra panelini kapat\t' + logic.PANEL_KEY : 'Sıra panelini aç\t' + logic.PANEL_KEY;
  }

  /** Sıra paneli entries, shared by the app menu and the tray menu. */
  function panelMenuItems() {
    return [
      { label: panelToggleLabel(), click: () => togglePanelOpen() },
      {
        label: 'Sıra paneli: tıklama geçirsin',
        type: 'checkbox',
        checked: state.panelClickThrough !== false,
        click: () => togglePanelClickThrough()
      },
      {
        label: 'Sıra paneli saydamlığı',
        submenu: logic.PANEL_OPACITIES.map(value => ({
          label: '%' + Math.round(value * 100),
          type: 'radio',
          checked: state.panelOpacity === value,
          click: () => setPanelOpacity(value)
        }))
      },
      { label: 'Sıra panelini sol alta al', enabled: !!panelWin, click: () => snapPanel() }
    ];
  }

  function buildMenu() {
    const quitLabel = updater.isReady() ? 'Yeniden başlat ve güncelle' : 'Çıkış';
    return Menu.buildFromTemplate([
      {
        label: 'Dosya',
        submenu: [
          { label: 'Yeniden yükle\tF5', click: () => reloadFromUser() },
          { label: 'Oda değiştir…', click: () => changeRoom() },
          testRoomMenuItem(),
          { label: 'Oyuncu adı…', click: () => changePlayerName() },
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
          ...panelMenuItems(),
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
                'Normal, Kompakt şerit, Çerçevesiz mini, Yarı saydam.',
                'Sıra paneli: ayrı, küçük, yarı saydam pencere (4 tuşu); tutamaktan sürüklenir, × ile kapanır.',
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
      { label: inGame ? '🎮 Oyunda: ' + playerName() : 'Oyun penceresi kapalı', enabled: false },
      { label: 'Normal görünüm', click: () => setMode('normal', { reveal: 'focus' }) },
      ...panelMenuItems(),
      ...ciktiMenuItems(),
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
        checked: logic.wantsClickThrough(state),
        click: () => toggleClickThrough()
      },
      { label: 'Opaklığı artır', click: () => bumpOpacity(0.05) },
      { label: 'Opaklığı azalt', click: () => bumpOpacity(-0.05) },
      { type: 'separator' },
      { label: 'Yeniden yükle', click: () => reloadFromUser() },
      { label: 'Oda değiştir…', click: () => changeRoom() },
      testRoomMenuItem(),
      { label: 'Oyuncu adı…', click: () => changePlayerName() },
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

  /**
   * Tray image from real 16 / 32 / 48 px PNGs (same art as the app icon), added as
   * 1x / 2x / 3x so Windows picks the right one at any display scale. Falls back to
   * icon.ico and then icon.png, and never to an empty image.
   */
  function trayImage() {
    const image = nativeImage.createEmpty();
    for (const [name, scale] of [['tray-16.png', 1], ['tray-32.png', 2], ['tray-48.png', 3]]) {
      try {
        image.addRepresentation({ scaleFactor: scale, buffer: fs.readFileSync(assetFile(name)) });
      } catch (error) {
        console.error('tepsi simgesi okunamadı', name, error.message);
      }
    }
    if (!image.isEmpty()) return image;
    const ico = nativeImage.createFromPath(assetFile('icon.ico'));
    if (!ico.isEmpty()) return ico;
    const png = nativeImage.createFromPath(iconFile());
    return png.isEmpty() ? png : png.resize({ width: 32, height: 32 });
  }

  function createTray() {
    try {
      tray = new Tray(trayImage());
      applyTrayTooltip();
      tray.on('click', () => reveal(true));
      tray.on('double-click', () => reveal(true));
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
    applyRoomChrome();
  });
  ipcMain.on('mz-retry', () => loadSite());
  // Rows come from the main window's page (read-only), are cleaned here, then go to the panel.
  ipcMain.on('mz-rows', (event, rows) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
    lastRows = logic.sanitizeRows(rows);
    sendRowsToPanel();
  });
  ipcMain.on('mz-panel', (event, msg) => {
    if (!panelWin || panelWin.isDestroyed() || event.sender !== panelWin.webContents) return;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'hover') { panelHover = !!msg.over; applyPanelMouse(); }
    else if (msg.type === 'drag') { if (msg.phase === 'start') startPanelDrag(); else stopPanelDrag(true); }
    else if (msg.type === 'fit') fitPanel(msg.height);
    else if (msg.type === 'ready') sendRowsToPanel();
    else if (msg.type === 'close') setPanelOpen(false);
  });
  ipcMain.on('mz-ui', (_event, msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'mode') setMode(msg.mode, {});
    else if (msg.type === 'typing') typing = !!msg.value;
    else if (msg.type === 'panel') togglePanelOpen();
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
      applyRoomChrome();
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
    clearInterval(gameTimer);
    clearInterval(ciktiRetryTimer);
    stopForegroundWatch();
    unregisterCikti();
    // Quitting keeps panelOpen (the panel returns next launch); just stop its window.
    closePanelWindow();
  });

  app.on('will-quit', () => {
    stopForegroundWatch();
    try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
    if (tray) tray.destroy();
  });

  function runLauncher() {
    launcher = createLauncher({
      version: app.getVersion(),
      notes: logic.notesForVersion(app.getVersion()),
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
        await pause(45000);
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
    startCikti();
    updateMenus();
    // The Sıra paneli comes back if it was open when the app last closed.
    if (state.panelOpen) createPanelWindow();
    closeLauncher();
    await loadSite();
    if (state.mode === 'transparent' && state.clickThrough) {
      notify('Tıklama geçişi açık. Kapatmak için tepsi simgesine sağ tıklayın');
    }
    updater.start();
    pollGame();
    gameTimer = setInterval(pollGame, logic.GAME_POLL_MS);
    pollTimer = setInterval(pollSite, logic.POLL_MS);
    setTimeout(pollSite, 5000);
  });
}
