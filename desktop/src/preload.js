'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/*
 * Oyundayım bridge for the site: read-only facts from the app (game window open, player name).
 * The site itself decides what to write to its presence entry; this file has no database code.
 */
let appGame = { inGame: false, name: '' };
try {
  contextBridge.exposeInMainWorld('mzApp', {
    inGame: () => appGame.inGame,
    playerName: () => appGame.name
  });
} catch (error) {
  /* exposed once per page */
}

function updateAppGame(opts) {
  const next = { inGame: !!(opts && opts.inGame), name: String((opts && opts.playerName) || '') };
  if (next.inGame === appGame.inGame && next.name === appGame.name) return;
  appGame = next;
  // A plain notice; the page reads mzApp.inGame() itself.
  window.dispatchEvent(new Event('mz-ingame'));
}

let chrome = null;
let domReady = false;
let barBuilt = false;

function isAppPage() {
  return location.hostname === 'burakkbatkal.github.io' || location.protocol === 'file:';
}

function applyCss(css) {
  let style = document.getElementById('mz-desktop-style');
  if (!css) {
    if (style) style.remove();
    return;
  }
  if (!style) {
    style = document.createElement('style');
    style.id = 'mz-desktop-style';
    (document.head || document.documentElement).appendChild(style);
  }
  style.textContent = css;
}

function send(type, extra) {
  ipcRenderer.send('mz-ui', Object.assign({ type }, extra || {}));
}

function ensureBar() {
  if (barBuilt) return;
  barBuilt = true;
  const bar = document.createElement('div');
  bar.id = 'mz-bar';
  bar.innerHTML = [
    '<button type="button" data-act="collapse" title="Daralt">▴</button>',
    '<button type="button" data-mode="normal">Normal</button>',
    '<button type="button" data-mode="compact">Kompakt şerit</button>',
    '<button type="button" data-mode="frameless">Çerçevesiz mini</button>',
    '<button type="button" data-mode="transparent">Yarı saydam</button>',
    '<button type="button" data-act="panel">Sıra paneli</button>',
    '<button type="button" data-act="top">Her zaman üstte</button>',
    '<button type="button" data-act="reload">Yenile</button>',
    '<span id="mz-update" class="mz-update" hidden></span>',
    '<label class="mz-opacity" hidden>Opaklık <input type="range" min="30" max="100" step="5" value="75" aria-label="Opaklık"></label>',
    '<button type="button" data-act="click">Tıklama geçişi</button>',
    '<button type="button" class="mz-win" data-act="minimize" hidden aria-label="Küçült">—</button>',
    '<button type="button" class="mz-win mz-close" data-act="close" hidden aria-label="Kapat">×</button>'
  ].join('');
  bar.addEventListener('click', event => {
    const upd = event.target.closest('#mz-update');
    if (upd && upd.classList.contains('mz-update-ready')) {
      event.preventDefault();
      send('update');
      return;
    }
    const modeBtn = event.target.closest('[data-mode]');
    if (modeBtn) {
      event.preventDefault();
      send('mode', { mode: modeBtn.dataset.mode });
      return;
    }
    const act = event.target.closest('[data-act]');
    if (!act) return;
    event.preventDefault();
    send(act.dataset.act);
  });
  const slider = bar.querySelector('input[type="range"]');
  slider.addEventListener('input', () => {
    send('opacity', { value: Number(slider.value) / 100 });
  });

  const tab = document.createElement('div');
  tab.id = 'mz-tab';
  tab.innerHTML = '<span class="mz-grip" title="Taşı"></span><button type="button" data-act="expand" title="Görünümü göster">☰</button>';
  tab.addEventListener('click', event => {
    if (!event.target.closest('[data-act="expand"]')) return;
    event.preventDefault();
    send('expand');
  });
  document.documentElement.append(bar, tab);
}

function paintBar(opts) {
  ensureBar();
  const collapsed = !!opts.barCollapsed;
  document.documentElement.classList.toggle('mz-bar-open', !collapsed);
  document.documentElement.classList.toggle('mz-bar-collapsed', collapsed);
  document.documentElement.classList.toggle('mz-frameless', opts.mode === 'frameless' || opts.mode === 'transparent');
  const bar = document.getElementById('mz-bar');
  bar.querySelectorAll('[data-mode]').forEach(button => {
    button.classList.toggle('mz-on', button.dataset.mode === opts.mode);
    button.setAttribute('aria-pressed', button.dataset.mode === opts.mode ? 'true' : 'false');
  });
  const pin = bar.querySelector('[data-act="top"]');
  if (pin) pin.classList.toggle('mz-on', !!opts.alwaysOnTop);
  const panelBtn = bar.querySelector('[data-act="panel"]');
  if (panelBtn) {
    panelBtn.classList.toggle('mz-on', !!opts.panelOpen);
    panelBtn.setAttribute('aria-pressed', opts.panelOpen ? 'true' : 'false');
  }
  const click = bar.querySelector('[data-act="click"]');
  if (click) click.classList.toggle('mz-on', !!opts.clickThrough);
  const opacity = bar.querySelector('.mz-opacity');
  const showOpacity = opts.mode !== 'normal';
  if (opacity) opacity.hidden = !showOpacity;
  const slider = bar.querySelector('input[type="range"]');
  if (slider && document.activeElement !== slider) {
    slider.value = String(Math.round((opts.opacity || 0.75) * 100));
  }
  const framed = opts.mode === 'normal' || opts.mode === 'compact';
  bar.querySelectorAll('.mz-win').forEach(button => {
    button.hidden = framed;
  });

  const upd = bar.querySelector('#mz-update');
  if (upd) {
    const text = String(opts.updateLabel || '');
    upd.textContent = text;
    upd.hidden = !text;
    upd.classList.toggle('mz-update-ready', !!(text && opts.updateReady));
    upd.title = opts.updateReady ? 'Yeniden başlat ve güncelle' : text;
    upd.setAttribute('role', opts.updateReady ? 'button' : 'status');
  }
}

function isStrip() {
  return document.documentElement.classList.contains('mz-strip');
}

/** Height of everything the strip shows; main.js resizes the window to it (height only). */
function reportFit() {
  if (!isStrip()) return;
  const main = document.querySelector('main');
  const grid = document.getElementById('grid');
  if (!main || !grid || !grid.children.length) return;
  const bottom = Math.ceil(main.getBoundingClientRect().bottom);
  if (bottom < 48) return;
  send('fit', { height: bottom });
}

let fitQueued = false;
function queueFit() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    reportFit();
  });
}

let fitObserver = null;
/** Content changes (Kayıtlar opened, Hepsi çıktı or Geri al shown) refit the strip. */
function watchFit() {
  if (fitObserver || typeof ResizeObserver !== 'function') return;
  const main = document.querySelector('main');
  if (!main) return;
  fitObserver = new ResizeObserver(queueFit);
  fitObserver.observe(main);
  document.addEventListener('toggle', queueFit, true);
}


// <mini-rows>
/** Pure: raw card facts read from the site's DOM -> rows in fixed CH1–CH4 order. */
function miniRows(raw) {
  function parseRem(text) {
    const m = /^(?:(\d+):)?(\d{1,3}):(\d{2})$/.exec(String(text == null ? '' : text).trim());
    if (!m) return null;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  function parseFill(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.min(100, Math.max(0, Math.round(n)));
  }
  const rows = (Array.isArray(raw) ? raw : []).map(item => {
    const c = Number(String(item && item.id || '').replace(/\D/g, ''));
    const secs = parseRem(item && item.rem);
    const at = (String(item && item.at || '').match(/(\d{1,2}:\d{2}(?::\d{2})?)\s*$/) || [])[1] || '';
    const cls = String(item && item.cls || '');
    const state = /(^|\s)urgent(\s|$)/.test(cls) ? 'urgent' : /(^|\s)soon(\s|$)/.test(cls) ? 'soon' : '';
    return {
      c,
      secs,
      rem: secs == null ? '--:--' : String(item.rem).trim(),
      at: secs == null ? '' : at,
      state: secs == null ? '' : state,
      fill: secs == null ? 0 : parseFill(item && item.fill)
    };
  }).filter(row => row.c > 0);
  rows.sort((a, b) => a.c - b.c);
  return rows;
}
// </mini-rows>

/** Read-only: countdown, next time, bar fill and state classes of the site's own cards. */
function readCards(root) {
  return Array.from((root || document).querySelectorAll('#grid .card')).map(card => {
    const rem = card.querySelector('.rem');
    const at = card.querySelector('.at');
    const bar = card.querySelector('.bar i');
    const fill = bar ? parseFloat(String(bar.style.width || '').replace('%', '')) : NaN;
    return {
      id: card.id,
      rem: rem ? rem.textContent : '',
      at: at ? at.textContent : '',
      cls: card.className,
      fill: Number.isFinite(fill) ? fill : 0
    };
  });
}

/** "Genel + Kızıl Orman Sonu" view: the site embeds the second room's page (same origin); read-only too. */
function kosDocument() {
  try {
    const frame = document.getElementById('kosFrame');
    const doc = frame && !frame.hidden ? frame.contentDocument : null;
    return doc && doc.getElementById('grid') ? doc : null;
  } catch (error) {
    return null;
  }
}

let rowsObserver = null;
let kosObserver = null;
let kosObserved = null;
let rowsTimer = null;
let rowsQueued = false;
let lastRowsJson = '';

/**
 * Read-only: the panel window gets the site's own countdowns through the main process.
 * Only sent while the panel is open, and only when something changed.
 */
function sendRows(force) {
  rowsQueued = false;
  if (!chrome || !chrome.panelOpen) return;
  const rows = miniRows(readCards());
  const kos = kosDocument();
  const payload = kos ? { both: [rows, miniRows(readCards(kos))] } : rows;
  if (kos) watchKosGrid(kos.getElementById('grid'));
  const json = JSON.stringify(payload);
  if (!force && json === lastRowsJson) return;
  lastRowsJson = json;
  ipcRenderer.send('mz-rows', payload);
}

function watchKosGrid(grid) {
  if (!grid || grid === kosObserved || typeof MutationObserver !== 'function') return;
  if (kosObserver) kosObserver.disconnect();
  kosObserved = grid;
  kosObserver = new MutationObserver(queueRows);
  kosObserver.observe(grid, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
}

function queueRows() {
  if (rowsQueued) return;
  rowsQueued = true;
  requestAnimationFrame(() => sendRows(false));
}

function watchRows() {
  const open = !!(chrome && chrome.panelOpen);
  if (!open) {
    if (rowsObserver) { rowsObserver.disconnect(); rowsObserver = null; }
    if (kosObserver) { kosObserver.disconnect(); kosObserver = null; kosObserved = null; }
    if (rowsTimer) { clearInterval(rowsTimer); rowsTimer = null; }
    lastRowsJson = '';
    return;
  }
  const grid = document.getElementById('grid');
  if (grid && !rowsObserver && typeof MutationObserver === 'function') {
    rowsObserver = new MutationObserver(queueRows);
    rowsObserver.observe(grid, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  }
  // The observer covers the site's own updates; this only repairs a missed one.
  if (!rowsTimer) rowsTimer = setInterval(() => sendRows(false), 2000);
  sendRows(true);
}

function isTypingTarget(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable;
}

/** main.js uses this so the 0-3 view keys are ignored while a field has focus. */
function wireTyping() {
  if (document.documentElement.dataset.mzTypingWired) return;
  document.documentElement.dataset.mzTypingWired = '1';
  document.addEventListener('focusin', event => send('typing', { value: isTypingTarget(event.target) }), true);
  document.addEventListener('focusout', () => send('typing', { value: false }), true);
}

function apply(opts) {
  chrome = opts || chrome;
  if (!chrome || !domReady || !isAppPage()) return;
  const strip = chrome.mode === 'compact' || chrome.mode === 'frameless';
  document.documentElement.classList.toggle('mz-compact', chrome.mode === 'compact');
  document.documentElement.classList.toggle('mz-strip', strip);
  document.documentElement.dataset.mzMode = chrome.mode || 'normal';
  applyCss(chrome.css || '');
  paintBar(chrome);
  wireTyping();
  watchRows();
  updateAppGame(chrome);
  if (strip) {
    watchFit();
    requestAnimationFrame(() => requestAnimationFrame(reportFit));
  }
}

function reportRoom() {
  if (location.hostname !== 'burakkbatkal.github.io') return;
  const params = new URLSearchParams(location.search);
  const room = params.get('oda') || 'genel';
  // Two-room view: reported as the pseudo room 'ikisi' ('test-ikisi' with ?oda=test).
  ipcRenderer.send('mz-room', params.get('gorunum') === 'ikisi' ? (room === 'test' ? 'test-ikisi' : 'ikisi') : room);
}

function wireOffline() {
  const button = document.getElementById('retry');
  if (!button || button.dataset.wired) return;
  button.dataset.wired = '1';
  button.addEventListener('click', () => ipcRenderer.send('mz-retry'));
}

function boot() {
  domReady = true;
  if (location.protocol === 'file:') wireOffline();
  else reportRoom();
  apply(chrome);
  ipcRenderer.send('mz-hello');
}

ipcRenderer.on('mz-chrome', (_event, payload) => apply(payload));

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
