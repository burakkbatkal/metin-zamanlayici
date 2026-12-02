'use strict';

const crypto = require('crypto');

/** Live site. The desktop shell is a window around this URL, not a copy of it. */
const SITE_URL = 'https://burakkbatkal.github.io/metin-zamanlayici/';
const APP_TITLE = 'Metin Zamanlayıcı';
const UPDATE_NOTIFICATION = 'Yeni sürüm hazır, yeniden başlat';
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
  { id: 'transparent', label: 'Yarı saydam', key: '3' },
  { id: 'mini', label: 'Mini sıra', key: '4' }
];

const MODE_IDS = MODES.map(mode => mode.id);

function sanitizeRoom(value) {
  return String(value == null ? '' : value).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
}

function buildSiteUrl(base, room) {
  const url = new URL(base || SITE_URL);
  const clean = sanitizeRoom(room);
  if (clean) url.searchParams.set('oda', clean);
  return url.toString();
}

function roomFromUrl(url) {
  try {
    return sanitizeRoom(new URL(url).searchParams.get('oda') || '');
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
  return mode === 'frameless' || mode === 'transparent' || mode === 'mini';
}

function isOverlayMode(mode) {
  return mode === 'compact' || mode === 'frameless' || mode === 'transparent' || mode === 'mini';
}

/** Windows that need a different BrowserWindow: framed, plain frameless, or the see-through mini list. */
function windowKind(mode) {
  if (mode === 'mini') return 'mini';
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

const MINI_WIDTH = 220;
const MINI_DEFAULT_HEIGHT = 120;
const MINI_MARGIN = 16;

/**
 * Mini sıra: small see-through list. Default is the lower-left of the work area
 * (over a windowed game). The saved position is kept when it is still on a display;
 * width is fixed, height auto-fits to the four rows.
 */
function miniBounds(workArea, saved, workAreas, snap) {
  const height = clamp(Math.round((saved && Number(saved.height)) || MINI_DEFAULT_HEIGHT), 60, Math.min(220, workArea.height));
  const width = Math.min(MINI_WIDTH, workArea.width);
  const usable = !!saved && isBoundsOnScreen(saved, workAreas);
  if (usable && !snap) return { x: saved.x, y: saved.y, width, height };
  return {
    x: Math.round(workArea.x + MINI_MARGIN),
    y: Math.round(workArea.y + workArea.height - height - MINI_MARGIN),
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

/** Click-through is on in Yarı saydam (opt-in) and Mini sıra (default on). */
function wantsClickThrough(state) {
  if (!state) return false;
  if (state.mode === 'transparent') return !!state.clickThrough;
  if (state.mode === 'mini') return state.miniClickThrough !== false;
  return false;
}

/** Mini sıra stays clickable while the pointer is on the drag handle or dragging. */
function ignoreMouse(state, overHandle, dragging) {
  if (!wantsClickThrough(state)) return false;
  return !(state.mode === 'mini' && (overHandle || dragging));
}

function defaultBounds(mode, workArea) {
  if (mode === 'compact') return compactBounds(workArea, null);
  if (mode === 'frameless') return compactBounds(workArea, null);
  if (mode === 'transparent') return centeredBounds(workArea, 720, 480);
  if (mode === 'mini') return miniBounds(workArea, null, [workArea], false);
  return centeredBounds(workArea, 1100, 800);
}

function defaultState() {
  return {
    mode: 'normal',
    alwaysOnTop: false,
    opacity: OPACITY_DEFAULT,
    stripOpacity: 1,
    clickThrough: false,
    miniClickThrough: true,
    barCollapsed: false,
    room: '',
    bounds: { normal: null, compact: null, frameless: null, transparent: null, mini: null }
  };
}

function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;
  const bounds = { ...base.bounds };
  for (const id of MODE_IDS) {
    bounds[id] = finiteBounds(raw.bounds && raw.bounds[id]);
  }
  return {
    mode: MODE_IDS.includes(raw.mode) ? raw.mode : 'normal',
    alwaysOnTop: !!raw.alwaysOnTop,
    opacity: clampOpacity(raw.opacity == null ? OPACITY_DEFAULT : raw.opacity),
    stripOpacity: clampOpacity(raw.stripOpacity == null ? 1 : raw.stripOpacity),
    clickThrough: !!raw.clickThrough,
    miniClickThrough: raw.miniClickThrough !== false,
    barCollapsed: !!raw.barCollapsed,
    room: sanitizeRoom(raw.room || ''),
    bounds
  };
}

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
  return {
    stage: 'downloading',
    text: `Yeni sürüm indiriliyor (${version})`,
    percent,
    detail: parts.join('  ·  ')
  };
}

module.exports = {
  LAUNCHER_CHECK_TIMEOUT_MS,
  LAUNCHER_STALL_MS,
  LAUNCHER_TEXT,
  formatMB,
  formatSpeed,
  downloadStatus,
  SITE_URL,
  APP_TITLE,
  UPDATE_NOTIFICATION,
  OFFLINE_MESSAGE,
  POLL_MS,
  UPDATE_CHECK_MS,
  OPACITY_MIN,
  OPACITY_MAX,
  OPACITY_DEFAULT,
  MODES,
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
  miniBounds,
  dragBounds,
  clampIntoArea,
  wantsClickThrough,
  ignoreMouse,
  MINI_WIDTH,
  MINI_DEFAULT_HEIGHT,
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
