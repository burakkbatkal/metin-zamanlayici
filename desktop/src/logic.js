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
  { id: 'transparent', label: 'Yarı saydam', key: '3' }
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
  return mode === 'frameless' || mode === 'transparent';
}

function isOverlayMode(mode) {
  return mode === 'compact' || mode === 'frameless' || mode === 'transparent';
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

const STRIP_DEFAULT_HEIGHT = 110;
const STRIP_MAX_HEIGHT = 160;

/**
 * Thin strip at the top-right of the work area.
 * Width defaults to half the work area (two game clients side by side).
 * Height defaults to ~110px. A short saved height is kept; a tall one is not.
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
    clickThrough: false,
    barCollapsed: false,
    room: '',
    bounds: { normal: null, compact: null, frameless: null, transparent: null }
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
    clickThrough: !!raw.clickThrough,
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
  defaultBounds,
  defaultState,
  normalizeState
};
