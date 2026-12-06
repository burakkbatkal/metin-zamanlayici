'use strict';

const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, screen, session, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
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
  const updater = setupUpdater({
    app,
    getWindow: () => mainWindow,
    onStatus: () => {
      try {
        if (typeof updateMenus === 'function') updateMenus();
        if (typeof sendChrome === 'function') sendChrome();
      } catch { /* first ticks can arrive before the menus exist */ }
    }
  });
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
  // Sıra paneli windows: slot 0 (always) and slot 1 (only in the "Genel + Kızıl Orman Sonu" view).
  const panels = [0, 1].map(slot => ({ slot, win: null, hover: false, drag: null }));
  let lastRows = [[], []];
  let inGame = false;
  let gameTimer = null;
  let gameChecking = false;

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
      playerName: playerName(),
      updateLabel: updater.barLabel(),
      updateReady: updater.isReady()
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
      if (win === mainWindow && !recreating) closePanelWindows();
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

  const panelKey = p => (p.slot === 1 ? 'panel2' : 'panel');
  const panelAlive = p => !!p.win && !p.win.isDestroyed();
  const anyPanel = () => panels.some(panelAlive);
  const panelFor = sender => panels.find(p => panelAlive(p) && p.win.webContents === sender);
  /** Slots the current room needs: both in the two-room view, otherwise just the first. */
  const wantedSlots = () => (logic.isBothRoom(state.room) ? [0, 1] : [0]);

  function applyPanelMouse(p) {
    if (!panelAlive(p)) return;
    p.win.setIgnoreMouseEvents(logic.panelIgnoreMouse(state, p.hover, !!p.drag), { forward: true });
  }

  function panelArea() {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const box = mainWindow.getBounds();
      return screen.getDisplayNearestPoint({ x: box.x + 20, y: box.y + 20 }).workArea;
    }
    return screen.getPrimaryDisplay().workArea;
  }

  function createPanelWindow(p) {
    if (panelAlive(p)) return;
    const bounds = logic.panelBounds(panelArea(), state.bounds[panelKey(p)], workAreas(), false, p.slot);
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
    p.win = win;
    win.setMenuBarVisibility(false);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.on('move', () => rememberPanelBounds(p));
    win.on('closed', () => {
      if (p.win === win) p.win = null;
      stopPanelDrag(p, false);
      p.hover = false;
      // Not a state change: a user close goes through setPanelOpen(false) first, and
      // quitting keeps panelOpen so the panel comes back on the next launch.
      updateMenus();
      sendChrome();
    });
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      win.showInactive();
      applyPanelMouse(p);
      sendRowsToPanel();
    });
    win.loadFile(path.join(__dirname, 'panel.html')).catch(error => console.error('panel yüklenemedi', error));
  }

  function closePanelWindow(p) {
    stopPanelDrag(p, false);
    if (panelAlive(p)) p.win.destroy();
    p.win = null;
  }

  function closePanelWindows() {
    panels.forEach(closePanelWindow);
  }

  function rememberPanelBounds(p) {
    if (!panelAlive(p)) return;
    const box = logic.finiteBounds(p.win.getBounds());
    if (!box) return;
    state.bounds[panelKey(p)] = box;
    saveStateSoon();
  }

  function sendRowsToPanel() {
    const test = logic.isTestRoom(state.room);
    panels.forEach(p => {
      if (!panelAlive(p) || p.win.webContents.isLoading()) return;
      const rows = lastRows[p.slot] || [];
      const title = logic.panelTitle(state.room, p.slot);
      p.win.webContents.send('mz-panel-rows', { rows, badges: logic.panelBadges(rows) });
      p.win.webContents.send('mz-panel-style', { alpha: state.panelOpacity, testRoom: test, title });
      const base = test ? logic.TEST_ROOM_LABEL : 'Metin Sırası';
      p.win.setTitle(title && !test ? base + ' – ' + title : base);
    });
  }

  /** Opens the panels the room needs and closes the rest (only while the Sıra paneli is on). */
  function syncPanel() {
    const want = state.panelOpen ? wantedSlots() : [];
    panels.forEach(p => {
      if (want.includes(p.slot)) createPanelWindow(p);
      else closePanelWindow(p);
    });
    if (!want.includes(1)) lastRows[1] = [];
    sendChrome();
    updateMenus();
  }

  function setPanelOpen(open) {
    state.panelOpen = !!open;
    saveState();
    syncPanel();
  }

  function togglePanelOpen() {
    setPanelOpen(logic.togglePanel(state).panelOpen);
  }

  function togglePanelClickThrough() {
    state.panelClickThrough = state.panelClickThrough === false;
    saveState();
    panels.forEach(applyPanelMouse);
    updateMenus();
  }

  function setPanelOpacity(value) {
    state.panelOpacity = logic.normalizePanelOpacity(value);
    saveState();
    sendRowsToPanel();
    updateMenus();
  }

  function snapPanel() {
    panels.forEach(p => {
      if (!panelAlive(p)) return;
      const bounds = logic.panelBounds(panelArea(), state.bounds[panelKey(p)], workAreas(), true, p.slot);
      p.win.setBounds(bounds);
      state.bounds[panelKey(p)] = bounds;
    });
    saveState();
  }

  function startPanelDrag(p) {
    if (!panelAlive(p)) return;
    stopPanelDrag(p, false);
    const from = screen.getCursorScreenPoint();
    const start = p.win.getBounds();
    p.drag = { from, start, startedAt: Date.now(), timer: null };
    applyPanelMouse(p);
    p.drag.timer = setInterval(() => {
      if (!p.drag || !panelAlive(p)) return stopPanelDrag(p, true);
      // Failsafe if the mouse-up never reaches the page.
      if (Date.now() - p.drag.startedAt > 15000) return stopPanelDrag(p, true);
      const to = screen.getCursorScreenPoint();
      const area = screen.getDisplayNearestPoint(to).workArea;
      p.win.setBounds(logic.clampIntoArea(logic.dragBounds(p.drag.start, p.drag.from, to), area));
    }, 16);
  }

  function stopPanelDrag(p, save) {
    if (!p.drag) return;
    clearInterval(p.drag.timer);
    p.drag = null;
    if (save !== false) rememberPanelBounds(p);
    applyPanelMouse(p);
  }

  function fitPanel(p, contentHeight) {
    if (!panelAlive(p) || p.drag) return;
    const bounds = p.win.getBounds();
    const next = logic.fitBounds(bounds, contentHeight, 0, screen.getDisplayNearestPoint({ x: bounds.x + 20, y: bounds.y + 20 }).workArea);
    if (!next || Math.abs(bounds.height - next.height) < 2) return;
    p.win.setBounds(next);
    state.bounds[panelKey(p)] = next;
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
    tray.setToolTip(logic.trayTooltip(state.room));
  }

  function applyRoomChrome() {
    applyTrayTooltip();
    if (state.panelOpen) syncPanel(); // one panel, or two in the "Genel + Kızıl Orman Sonu" view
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
    return setRoom(logic.roomForToggle(on, state.room));
  }

  /** Dosya / tray: the two-room view (Genel + Kızıl Orman Sonu). A menu entry, not a new button. */
  function bothRoomMenuItem() {
    return {
      label: 'Genel + ' + logic.KOS_LABEL,
      type: 'checkbox',
      checked: logic.isBothRoom(state.room),
      click: item => { setRoom(item.checked ? logic.BOTH_ROOM : logic.MAIN_ROOM); }
    };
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
      hint: 'Boş bırakırsan genel oda açılır; ikisi için: ikisi'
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
      { label: 'Sıra panelini sol alta al', enabled: anyPanel(), click: () => snapPanel() }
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
          bothRoomMenuItem(),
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
            label: updater.menuLabel(),
            click: () => {
              if (updater.isReady()) updater.installNow();
              else updater.check({ fromUser: true });
            }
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
      bothRoomMenuItem(),
      testRoomMenuItem(),
      { label: 'Oyuncu adı…', click: () => changePlayerName() },
      {
        label: updater.menuLabel(),
        click: () => {
          if (updater.isReady()) updater.installNow();
          else updater.check({ fromUser: true });
        }
      },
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
    lastRows = logic.sanitizeRowGroups(rows);
    sendRowsToPanel();
  });
  ipcMain.on('mz-panel', (event, msg) => {
    const panel = panelFor(event.sender);
    if (!panel) return;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'hover') { panel.hover = !!msg.over; applyPanelMouse(panel); }
    else if (msg.type === 'drag') { if (msg.phase === 'start') startPanelDrag(panel); else stopPanelDrag(panel, true); }
    else if (msg.type === 'fit') fitPanel(panel, msg.height);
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
    else if (msg.type === 'update') {
      if (updater.isReady()) updater.installNow();
      else updater.check({ fromUser: true });
    }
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
    // Quitting keeps panelOpen (the panel returns next launch); just stop its window.
    closePanelWindows();
  });

  app.on('will-quit', () => {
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
    updateMenus();
    // The Sıra paneli comes back if it was open when the app last closed.
    if (state.panelOpen) syncPanel();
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
