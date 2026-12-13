'use strict';

const crypto = require('crypto');

/** Live site. The desktop shell is a window around this URL, not a copy of it. */
const SITE_URL = 'https://burakkbatkal.github.io/metin-zamanlayici/';
const APP_TITLE = 'Metin Zamanlayıcı';
const UPDATE_NOTIFICATION = 'Yeni sürüm hazır, yeniden başlat';

/**
 * Label of the existing "Güncellemeyi denetle" item (Yardım and tray) as a check runs.
 * Idle (or unknown) keeps the original wording.
 */
function updateMenuLabel(status, version) {
  const kind = status && status.kind;
  const ver = String(version == null ? '' : version);
  if (kind === 'checking') return 'Kontrol ediliyor…';
  if (kind === 'uptodate') return 'Güncelsin' + (ver ? ' (' + ver + ')' : '');
  if (kind === 'downloading') {
    const n = Math.min(100, Math.max(0, Math.floor(Number(status.percent) || 0)));
    return 'İndiriliyor %' + n;
  }
  if (kind === 'ready') return 'Hazır – Yeniden başlat';
  if (kind === 'error') {
    const msg = String(status.message || 'bilinmiyor').replace(/\s+/g, ' ').trim().slice(0, 40);
    return 'Hata: ' + msg;
  }
  return 'Güncellemeyi denetle';
}
const OFFLINE_MESSAGE = 'Bağlantı yok, tekrar dene';
const POLL_MS = 60 * 1000;
const UPDATE_CHECK_MS = 30 * 60 * 1000;
const OPACITY_MIN = 0.3;
const OPACITY_MAX = 1;
const OPACITY_DEFAULT = 0.75;

const MODES = [
  { id: 'normal', label: 'Normal', key: '0' },
  { id: 'compact', label: 'Kompakt şerit', key: '1' },
  { id: 'frameless', label: 'Çerçevesiz mini', key: '2' },
  { id: 'transparent', label: 'Yarı saydam', key: '3' }
];

/** Key 4 is not a view: it turns the separate "Sıra paneli" window on or off. */
const PANEL_KEY = '4';

const MODE_IDS = MODES.map(mode => mode.id);

const MAIN_ROOM = 'genel';
const TEST_ROOM = 'test';
const TEST_ROOM_LABEL = 'TEST ODASI';

function sanitizeRoom(value) {
  return String(value == null ? '' : value).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
}

/**
 * "Genel + Kızıl Orman Sonu" is a view of two rooms at once (site ?gorunum=ikisi), kept in the
 * app as the pseudo room 'ikisi' ('test-ikisi' = test + test-kizilorman). It is never sent as ?oda=.
 */
const BOTH_ROOM = 'ikisi';
const TEST_BOTH_ROOM = 'test-ikisi';
const KOS_ROOM = 'kizilorman';
const KOS_SUFFIX = '-kizilorman';
const KOS_LABEL = 'Kızıl Orman Sonu';
const GENEL_LABEL = 'Genel';

function isBothRoom(room) {
  const r = sanitizeRoom(room);
  return r === BOTH_ROOM || r === TEST_BOTH_ROOM;
}

function isTestRoom(room) {
  const r = sanitizeRoom(room);
  return r === TEST_ROOM || r === TEST_BOTH_ROOM;
}

function isKosRoom(room) {
  const r = sanitizeRoom(room);
  return r === KOS_ROOM || r.endsWith(KOS_SUFFIX);
}

/** Menu toggle on -> test, off -> genel. Inside the two-room view the toggle stays in that view. */
function roomForToggle(testOn, current) {
  if (isBothRoom(current)) return testOn ? TEST_BOTH_ROOM : BOTH_ROOM;
  return testOn ? TEST_ROOM : MAIN_ROOM;
}

/** Small title of a Sıra paneli ('' = no title: custom rooms keep the plain "Metin Sırası"). */
function panelTitle(room, slot) {
  if (isBothRoom(room)) return slot === 1 ? KOS_LABEL : GENEL_LABEL;
  if (isKosRoom(room)) return KOS_LABEL;
  const r = sanitizeRoom(room);
  return !r || r === MAIN_ROOM || r === TEST_ROOM ? GENEL_LABEL : '';
}

function trayTooltip(room) {
  const parts = [APP_TITLE];
  if (isTestRoom(room)) parts.push(TEST_ROOM_LABEL);
  return parts.join(' – ');
}

function buildSiteUrl(base, room) {
  const url = new URL(base || SITE_URL);
  const clean = sanitizeRoom(room);
  if (isBothRoom(clean)) {
    url.searchParams.set('gorunum', 'ikisi');
    if (isTestRoom(clean)) url.searchParams.set('oda', TEST_ROOM);
    else url.searchParams.delete('oda');
    return url.toString();
  }
  if (clean) url.searchParams.set('oda', clean);
  return url.toString();
}

function roomFromUrl(url) {
  try {
    const params = new URL(url).searchParams;
    const oda = sanitizeRoom(params.get('oda') || '');
    if (params.get('gorunum') === 'ikisi') return oda === TEST_ROOM ? TEST_BOTH_ROOM : BOTH_ROOM;
    return oda;
  } catch {
    return '';
  }
}

function roomFromArgv(argv) {
  const args = Array.isArray(argv) ? argv.slice(1) : [];
  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);
    if (arg.startsWith('--oda=')) return sanitizeRoom(arg.slice(6));
    if (arg === '--oda' && args[i + 1]) return sanitizeRoom(args[i + 1]);
    if (/^https?:\/\//i.test(arg)) return roomFromUrl(arg);
  }
  return '';
}

function isSiteUrl(url, siteBase) {
  try {
    const got = new URL(url);
    const site = new URL(siteBase || SITE_URL);
    if (got.origin !== site.origin) return false;
    const prefix = site.pathname.replace(/\/$/, '');
    return got.pathname === site.pathname || got.pathname === prefix || got.pathname.startsWith(prefix + '/');
  } catch {
    return false;
  }
}

function contentMarker(body) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  return crypto.createHash('sha256').update(data).digest('hex');
}

function probeUrl(siteBase, now) {
  const url = new URL(siteBase || SITE_URL);
  url.searchParams.set('mz-probe', String(now || Date.now()));
  return url.toString();
}

function shouldShowOffline(errorCode, isMainFrame) {
  if (!isMainFrame) return false;
  // -3 is ERR_ABORTED, which fires when we navigate away on purpose.
  if (errorCode === -3 || errorCode === 0) return false;
  return errorCode < 0;
}

function isFramelessMode(mode) {
  return mode === 'frameless' || mode === 'transparent';
}

function isOverlayMode(mode) {
  return mode === 'compact' || mode === 'frameless' || mode === 'transparent';
}

/** Main window kinds that need a different BrowserWindow: framed or frameless. */
function windowKind(mode) {
  return isFramelessMode(mode) ? 'frameless' : 'framed';
}

function modeFromDigit(key) {
  return MODES.find(mode => mode.key === String(key)) || null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function clampOpacity(value) {
  const pct = Math.round(Number(value) * 100);
  if (!Number.isFinite(pct)) return OPACITY_DEFAULT;
  return clamp(pct, OPACITY_MIN * 100, OPACITY_MAX * 100) / 100;
}

function stepOpacity(current, delta) {
  const pct = Math.round(clampOpacity(current) * 100 + Math.round(delta * 100));
  return clamp(pct, OPACITY_MIN * 100, OPACITY_MAX * 100) / 100;
}

function finiteBounds(bounds) {
  if (!bounds) return null;
  const box = {
    x: Number(bounds.x),
    y: Number(bounds.y),
    width: Number(bounds.width),
    height: Number(bounds.height)
  };
  if (!['x', 'y', 'width', 'height'].every(key => Number.isFinite(box[key]))) return null;
  if (box.width < 80 || box.height < 60) return null;
  return box;
}

function isBoundsOnScreen(bounds, workAreas) {
  const box = finiteBounds(bounds);
  if (!box || !Array.isArray(workAreas)) return false;
  const cx = box.x + Math.min(box.width / 2, 80);
  const cy = box.y + 24;
  return workAreas.some(area => area
    && cx >= area.x && cy >= area.y
    && cx < area.x + area.width && cy < area.y + area.height);
}

function centeredBounds(workArea, width, height) {
  const w = Math.min(width, workArea.width);
  const h = Math.min(height, workArea.height);
  return {
    x: Math.round(workArea.x + (workArea.width - w) / 2),
    y: Math.round(workArea.y + (workArea.height - h) / 2),
    width: Math.round(w),
    height: Math.round(h)
  };
}

const STRIP_DEFAULT_HEIGHT = 230;
const STRIP_MAX_HEIGHT = 420;
const STRIP_MIN_CONTENT = 72;

/**
 * Thin strip at the top-right of the work area.
 * Width defaults to half the work area (two game clients side by side).
 * Height defaults to ~230px incl. window frame (countdowns, time boxes, buttons, next-line). A saved
 * height up to STRIP_MAX_HEIGHT is kept; a taller one is not.
 */
function compactBounds(workArea, saved) {
  const minWidth = Math.min(640, workArea.width);
  const minHeight = Math.min(80, workArea.height);
  const maxHeight = Math.min(STRIP_MAX_HEIGHT, workArea.height);
  const width = clamp(Math.round(saved?.width || workArea.width / 2), minWidth, workArea.width);
  const preferred = saved?.height && saved.height <= STRIP_MAX_HEIGHT ? saved.height : STRIP_DEFAULT_HEIGHT;
  const height = clamp(Math.round(preferred), minHeight, maxHeight);
  return {
    x: Math.round(workArea.x + workArea.width - width),
    y: Math.round(workArea.y),
    width,
    height
  };
}

/**
 * Bounds for a strip mode (compact / frameless).
 * The player's saved position is kept when it is still on a display; the strip
 * snaps to the top-right only when asked to (snap) or when nothing usable is saved.
 */
function stripBounds(workArea, saved, workAreas, snap) {
  const usable = !!saved && Number(saved.height) <= STRIP_MAX_HEIGHT && isBoundsOnScreen(saved, workAreas);
  if (snap || !usable) {
    return compactBounds(workArea, usable ? saved : { width: saved && saved.width });
  }
  return { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
}

/**
 * New bounds after the page reported its content height.
 * Only the height changes: x, y and width stay where the player put them.
 * If the taller strip would run off the bottom of the work area it moves up just enough.
 */
function fitBounds(bounds, contentHeight, frameExtra, workArea) {
  const measured = Math.round(Number(contentHeight));
  if (!Number.isFinite(measured) || measured < 48 || !bounds) return null;
  const content = clamp(measured, STRIP_MIN_CONTENT, STRIP_MAX_HEIGHT);
  const extra = Math.max(0, Number(frameExtra) || 0);
  const height = Math.min(content + extra, workArea.height);
  let y = bounds.y;
  const bottom = workArea.y + workArea.height;
  if (y + height > bottom) y = Math.max(workArea.y, bottom - height);
  return { x: bounds.x, y, width: bounds.width, height };
}

function isStripMode(mode) {
  return mode === 'compact' || mode === 'frameless';
}

/** Which state field holds the opacity for a mode (normal has none). */
function opacityField(mode) {
  if (mode === 'transparent') return 'opacity';
  if (isStripMode(mode)) return 'stripOpacity';
  return null;
}

function modeOpacity(state) {
  const field = opacityField(state && state.mode);
  if (!field) return 1;
  return clampOpacity(state[field] == null ? (field === 'stripOpacity' ? 1 : OPACITY_DEFAULT) : state[field]);
}

/**
 * Digit shortcut 0-3 for the four views.
 * Returns the mode, or null for anything else: other keys, modifiers, key repeat,
 * or while the player is typing in a field on the page.
 */
function digitShortcut(input, typing) {
  if (!input || input.type !== 'keyDown' || typing) return null;
  if (input.isAutoRepeat || input.control || input.meta || input.alt || input.shift) return null;
  return modeFromDigit(input.key);
}

const PANEL_WIDTH = 236;
const PANEL_DEFAULT_HEIGHT = 140;
const PANEL_MARGIN = 16;
const PANEL_GAP = 8; // between the two panels of the two-room view

/**
 * Sıra paneli: small see-through window, separate from the main window.
 * Default is the lower-left of the work area (over a windowed game). The saved
 * position is kept when it is still on a display; width is fixed and the height
 * auto-fits to the four rows.
 */
function panelBounds(workArea, saved, workAreas, snap, slot) {
  const height = clamp(Math.round((saved && Number(saved.height)) || PANEL_DEFAULT_HEIGHT), 60, Math.min(220, workArea.height));
  const width = Math.min(PANEL_WIDTH, workArea.width);
  const usable = !!saved && isBoundsOnScreen(saved, workAreas);
  if (usable && !snap) return { x: saved.x, y: saved.y, width, height };
  return {
    x: Math.round(workArea.x + PANEL_MARGIN + (slot === 1 ? PANEL_WIDTH + PANEL_GAP : 0)),
    y: Math.round(workArea.y + workArea.height - height - PANEL_MARGIN),
    width,
    height
  };
}

/** Window bounds while the handle is dragged: same size, moved by the cursor delta. */
function dragBounds(start, from, to) {
  return {
    x: Math.round(start.x + (to.x - from.x)),
    y: Math.round(start.y + (to.y - from.y)),
    width: start.width,
    height: start.height
  };
}

/** Keeps a whole (small) window inside a work area. */
function clampIntoArea(bounds, area) {
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  return {
    x: clamp(bounds.x, area.x, area.x + area.width - width),
    y: clamp(bounds.y, area.y, area.y + area.height - height),
    width,
    height
  };
}

/** Main-window click-through exists only in Yarı saydam (opt-in). */
function wantsClickThrough(state) {
  return !!state && state.mode === 'transparent' && !!state.clickThrough;
}

/**
 * Sıra paneli ignores the mouse (the game gets the clicks) unless the pointer is on the
 * top handle (drag and ×) or the panel is being dragged. Off = always clickable.
 */
function panelIgnoreMouse(state, overHandle, dragging) {
  if (!state || state.panelClickThrough === false) return false;
  return !(overHandle || dragging);
}

/** Next saved state after the panel is turned on or off. */
function togglePanel(state) {
  return { ...state, panelOpen: !(state && state.panelOpen) };
}

/** Digit keys: 0-3 pick a view, 4 toggles the panel. Same guards as digitShortcut. */
function digitAction(input, typing) {
  if (!input || input.type !== 'keyDown' || typing) return null;
  if (input.isAutoRepeat || input.control || input.meta || input.alt || input.shift) return null;
  if (String(input.key) === PANEL_KEY) return { kind: 'panel' };
  const mode = modeFromDigit(input.key);
  return mode ? { kind: 'mode', mode } : null;
}

const ROW_CHANNELS = [1, 2, 3, 4];
const ROW_TIME = /^\d{1,3}:\d{2}(:\d{2})?$/;

/**
 * Rows the main window sends to the panel: at most four, one per channel,
 * { c, secs, rem, at, state, fill }. Anything else is dropped or cleaned, so a bad
 * message can never put odd text or markup into the panel.
 */
function sanitizeRows(rows) {
  if (!Array.isArray(rows)) return [];
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const c = Number(row.c);
    if (!ROW_CHANNELS.includes(c) || seen.has(c)) continue;
    seen.add(c);
    const num = row.secs === null || row.secs === undefined ? NaN : Number(row.secs);
    const valid = Number.isFinite(num) && ROW_TIME.test(String(row.rem));
    let fill = 0;
    if (valid && row.fill != null && Number.isFinite(Number(row.fill))) {
      fill = Math.min(100, Math.max(0, Math.round(Number(row.fill))));
    }
    out.push({
      c,
      secs: valid ? Math.max(0, Math.round(num)) : null,
      rem: valid ? String(row.rem) : '--:--',
      at: valid && ROW_TIME.test(String(row.at)) ? String(row.at) : '',
      state: valid && (row.state === 'soon' || row.state === 'urgent') ? row.state : '',
      fill: valid ? fill : 0
    });
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * What the page sends for the panels: a plain row list (one room) or { both: [genelRows, kosRows] }.
 * Always returns [rows for panel 1, rows for panel 2]; each list is cleaned like sanitizeRows.
 */
function sanitizeRowGroups(payload) {
  if (Array.isArray(payload)) return [sanitizeRows(payload), []];
  if (payload && typeof payload === 'object' && Array.isArray(payload.both)) {
    return [sanitizeRows(payload.both[0]), sanitizeRows(payload.both[1])];
  }
  return [[], []];
}

/** Where a bundled file lives: next to the app in Resources when packaged, in assets/ in development. */
function assetFile(resourcesPath, isPackaged, devDir, name) {
  const path = require('path');
  return isPackaged ? path.join(resourcesPath, 'assets', name) : path.join(devDir, '..', 'assets', name);
}

function defaultBounds(mode, workArea) {
  if (mode === 'compact') return compactBounds(workArea, null);
  if (mode === 'frameless') return compactBounds(workArea, null);
  if (mode === 'transparent') return centeredBounds(workArea, 720, 480);
  return centeredBounds(workArea, 1100, 800);
}

function defaultState() {
  return {
    mode: 'normal',
    alwaysOnTop: false,
    opacity: OPACITY_DEFAULT,
    stripOpacity: 1,
    clickThrough: false,
    panelOpen: false,
    panelClickThrough: true,
    panelOpacity: PANEL_OPACITY_DEFAULT,
    playerName: '',
    barCollapsed: false,
    room: '',
    bounds: { normal: null, compact: null, frameless: null, transparent: null, panel: null, panel2: null }
  };
}

function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;
  const bounds = { ...base.bounds };
  for (const id of MODE_IDS) {
    bounds[id] = finiteBounds(raw.bounds && raw.bounds[id]);
  }
  // 1.4.1 had "Mini sıra" as a main-window view. A saved 'mini' goes back to Normal
  // (an install stuck in it recovers on its own); its old position is the panel's position.
  const wasMini = raw.mode === 'mini';
  bounds.panel = finiteBounds(raw.bounds && (raw.bounds.panel || raw.bounds.mini));
  bounds.panel2 = finiteBounds(raw.bounds && raw.bounds.panel2);
  return {
    mode: MODE_IDS.includes(raw.mode) ? raw.mode : 'normal',
    alwaysOnTop: wasMini ? false : !!raw.alwaysOnTop,
    opacity: clampOpacity(raw.opacity == null ? OPACITY_DEFAULT : raw.opacity),
    stripOpacity: clampOpacity(raw.stripOpacity == null ? 1 : raw.stripOpacity),
    clickThrough: wasMini ? false : !!raw.clickThrough,
    panelOpen: !!raw.panelOpen,
    panelClickThrough: (raw.panelClickThrough == null ? raw.miniClickThrough : raw.panelClickThrough) !== false,
    panelOpacity: normalizePanelOpacity(raw.panelOpacity),
    playerName: sanitizeName(raw.playerName),
    barCollapsed: wasMini ? false : !!raw.barCollapsed,
    room: sanitizeRoom(raw.room || ''),
    bounds
  };
}

/** Background strength of the Sıra paneli (text stays sharp). */
const PANEL_OPACITIES = [0.3, 0.5, 0.7, 0.85, 1];
const PANEL_OPACITY_DEFAULT = 0.5;

function normalizePanelOpacity(value) {
  const n = Number(value);
  if (value == null || !Number.isFinite(n)) return PANEL_OPACITY_DEFAULT;
  let best = PANEL_OPACITIES[0];
  for (const option of PANEL_OPACITIES) {
    if (Math.abs(option - n) < Math.abs(best - n)) best = option;
  }
  return best;
}

/** Player name shown next to "oyunda": letters, digits, spaces and a few marks, 20 characters. */
function sanitizeName(value) {
  return String(value == null ? '' : value)
    .replace(/[^0-9A-Za-zÇĞİÖŞÜçğıöşü _.\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
}

/**
 * Next channel is the timed row with the smallest remaining time (its CH slot does not move).
 * last is the timed row with the largest remaining time (most recently spawned). Needs two
 * timed rows for last. Used for in-place emphasis; the panel no longer shows text badges.
 */
function panelBadges(rows) {
  let next = -1;
  let last = -1;
  (Array.isArray(rows) ? rows : []).forEach((row, index) => {
    if (!row || row.secs == null) return;
    if (next < 0 || row.secs < rows[next].secs) next = index;
    if (last < 0 || row.secs > rows[last].secs) last = index;
  });
  if (next >= 0 && next === last) last = -1;
  return { next, last };
}

/** The game window is found by its title only (a top-level window title, nothing from the game). */
const GAME_TITLE = 'HardMt2';

function isGameTitle(title) {
  return String(title == null ? '' : title).toLowerCase().includes(GAME_TITLE.toLowerCase());
}

/**
 * Output of: tasklist /v /fo csv /nh
 * Every CSV row ends with the window title. True when one of them names the game.
 */
function tasklistHasGame(stdout) {
  const lines = String(stdout == null ? '' : stdout).split(/\r?\n/);
  for (const line of lines) {
    if (!line.startsWith('"')) continue;
    const cells = line.slice(1, -1).split('","');
    if (cells.length >= 2 && isGameTitle(cells[cells.length - 1])) return true;
  }
  return false;
}

const GAME_POLL_MS = 15 * 1000;

const LAUNCHER_CHECK_TIMEOUT_MS = 10 * 1000;
const LAUNCHER_STALL_MS = 45 * 1000;

const LAUNCHER_TEXT = {
  checking: 'Güncellemeler kontrol ediliyor…',
  uptodate: 'Güncel',
  installing: 'Kuruluyor…',
  failed: 'Güncelleme kontrol edilemedi',
  starting: 'Başlatılıyor…'
};

function formatMB(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '0,0';
  return (n / (1024 * 1024)).toFixed(1).replace('.', ',');
}

function formatSpeed(bytesPerSecond) {
  const n = Number(bytesPerSecond);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1024 * 1024) return `${formatMB(n)} MB/sn`;
  return `${Math.round(n / 1024)} KB/sn`;
}

/** The bar never runs faster than minMs, so even a tiny update is visible. */
const LAUNCHER_MIN_DOWNLOAD_MS = 2500;
const LAUNCHER_INSTALL_HOLD_MS = 1500;

function shownPercent(real, elapsedMs, minMs) {
  const r = Math.min(100, Math.max(0, Number(real) || 0));
  const min = minMs == null ? LAUNCHER_MIN_DOWNLOAD_MS : minMs;
  if (!(min > 0)) return r;
  const paced = Math.min(100, Math.max(0, (Number(elapsedMs) || 0) / min * 100));
  return Math.min(r, paced);
}

function downloadStatus(version, progress) {
  const p = progress || {};
  const total = Number(p.total) > 0 ? Number(p.total) : 0;
  const transferred = Math.max(0, Number(p.transferred) || 0);
  let percent = Number(p.percent);
  if (!Number.isFinite(percent)) percent = total ? (transferred / total) * 100 : 0;
  percent = Math.min(100, Math.max(0, percent));
  const parts = [`%${Math.floor(percent)}`, `${formatMB(transferred)} / ${formatMB(total)} MB`];
  const speed = formatSpeed(p.bytesPerSecond);
  if (speed) parts.push(speed);
  const size = total ? ` (${formatMB(total)} MB)` : '';
  return {
    stage: 'downloading',
    text: `${version} indiriliyor${size}`,
    percent,
    detail: parts.join('  ·  ')
  };
}

/** Shown in the launcher's "Yenilikler" box when the release has no notes of its own. */
const CHANGELOG = {
  '1.5.8': [
    'Sıra panelinde kartların altındaki çıkış saati kaldırıldı; geri sayım rakamları büyütüldü (20 px)'
  ],
  '1.5.7': [
    'Güncelleme denetimi ve indirme bitişi menüde ve pencerede görünür; hazır olunca yeniden başlat penceresi açılır',
    'Yeni "Genel + Kızıl Orman Sonu" görünümü: iki odanın süreleri alt alta; Sıra paneli iki ayrı pencere olarak açılır'
  ],
  '1.5.6': [
    'Sıra panelinde çıkış saati büyütüldü ve kontrastı artırıldı; geri sayım biraz küçültüldü'
  ],
  '1.5.5': [
    'Sıra paneli, sitedeki kanal kartları gibi dört sabit CH kutusu gösterir (geri sayım, çıkış saati, ilerleme çubuğu)'
  ],
  '1.5.4': [
    '6, 7, 8, 9 tuşlarıyla "Şimdi çıktı" işaretleme kaldırıldı'
  ],
  '1.5.3': [
    'Güncelleme sessiz kurulur; yalnızca Windows onay penceresi çıkar, uygulama kendiliğinden açılır'
  ],
  '1.5.2': [
    'Uygulama artık yönetici olarak açılır; açılışta Windows onay sorar'
  ],
  '1.5.1': [
    'Çıktı kısayolu: 6, 7, 8, 9 tuşları, sıra paneli açıkken ve HardMt2 öndeyken, CH1–CH4 için "Şimdi çıktı" işaretler',
    'Deneme odası: tepsi ve Dosya menüsünden test odası (gerçek odaya yazılmaz)',
    'Sıra panelinde işaretlenen satır kısa süre yanıp söner',
    'Aynı kanala 3 sn içinde ikinci basış yok sayılır'
  ],
  '1.5.0': [
    'Sıra panelinde SON ÇIKAN rozeti ve saydamlık seçimi',
    'Açılışta daha net güncelleme ekranı: indirme, kurulum ve yenilikler',
    'Oyundayım: HardMt2 açıkken sitede 🎮 isim oyunda görünür',
    'Oda değiştir ve oyuncu adı artık kendi küçük penceresinde',
    'Sitedeki EXP kutusu şeritte de görünür (günlük kazanç, 7 gün)'
  ],
  '1.4.2': [
    'Sıra paneli ayrı pencere oldu, ana pencere hep kontrol edilebilir',
    'Sistem tepsisi simgesi düzeldi',
    'Güncelleme yayını yarışı giderildi'
  ]
};

const GENERIC_NOTE = /^(metin zamanlay[ıi]c[ıi] masa[üu]st[üu]|desktop)\s*v?[\d.]+$/i;

/** Release notes (HTML or text, or a list of them) -> a few plain lines. */
function releaseNotesText(notes) {
  let raw = '';
  if (typeof notes === 'string') raw = notes;
  else if (Array.isArray(notes)) raw = notes.map(item => (item && item.note) || '').join('\n');
  const text = raw
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    .replace(/<\s*(br|\/p|\/h\d|\/div|\/ul|\/ol)[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  return text
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*[-*•]\s*/, '• ').trim())
    .filter(line => line && line !== '•' && !GENERIC_NOTE.test(line))
    .map(line => (line.startsWith('•') ? line : '• ' + line).slice(0, 120))
    .slice(0, 8);
}

/** Notes for a version: the release's own, else the short local changelog, else nothing. */
function notesForVersion(version, releaseNotes) {
  const fromRelease = releaseNotesText(releaseNotes);
  if (fromRelease.length) return fromRelease;
  return (CHANGELOG[version] || []).map(line => '• ' + line);
}

module.exports = {
  PANEL_OPACITIES,
  PANEL_OPACITY_DEFAULT,
  normalizePanelOpacity,
  sanitizeName,
  panelBadges,
  GAME_TITLE,
  GAME_POLL_MS,
  isGameTitle,
  tasklistHasGame,
  LAUNCHER_MIN_DOWNLOAD_MS,
  LAUNCHER_INSTALL_HOLD_MS,
  shownPercent,
  CHANGELOG,
  releaseNotesText,
  notesForVersion,
  LAUNCHER_CHECK_TIMEOUT_MS,
  LAUNCHER_STALL_MS,
  LAUNCHER_TEXT,
  formatMB,
  formatSpeed,
  downloadStatus,
  SITE_URL,
  APP_TITLE,
  UPDATE_NOTIFICATION,
  updateMenuLabel,
  OFFLINE_MESSAGE,
  POLL_MS,
  UPDATE_CHECK_MS,
  OPACITY_MIN,
  OPACITY_MAX,
  OPACITY_DEFAULT,
  MODES,
  MAIN_ROOM,
  TEST_ROOM,
  TEST_ROOM_LABEL,
  isTestRoom,
  isBothRoom,
  isKosRoom,
  panelTitle,
  sanitizeRowGroups,
  BOTH_ROOM,
  TEST_BOTH_ROOM,
  KOS_LABEL,
  GENEL_LABEL,
  roomForToggle,
  trayTooltip,
  sanitizeRoom,
  buildSiteUrl,
  roomFromUrl,
  roomFromArgv,
  isSiteUrl,
  contentMarker,
  probeUrl,
  shouldShowOffline,
  isFramelessMode,
  isOverlayMode,
  modeFromDigit,
  clampOpacity,
  stepOpacity,
  finiteBounds,
  isBoundsOnScreen,
  centeredBounds,
  compactBounds,
  stripBounds,
  windowKind,
  panelBounds,
  dragBounds,
  clampIntoArea,
  wantsClickThrough,
  panelIgnoreMouse,
  togglePanel,
  digitAction,
  sanitizeRows,
  assetFile,
  PANEL_KEY,
  PANEL_WIDTH,
  PANEL_DEFAULT_HEIGHT,
  fitBounds,
  isStripMode,
  opacityField,
  modeOpacity,
  digitShortcut,
  STRIP_DEFAULT_HEIGHT,
  STRIP_MAX_HEIGHT,
  defaultBounds,
  defaultState,
  normalizeState
};
