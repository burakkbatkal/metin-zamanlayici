'use strict';

const { ipcRenderer } = require('electron');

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
    '<button type="button" data-mode="mini">Mini sıra</button>',
    '<button type="button" data-act="top">Her zaman üstte</button>',
    '<button type="button" data-act="reload">Yenile</button>',
    '<label class="mz-opacity" hidden>Opaklık <input type="range" min="30" max="100" step="5" value="75" aria-label="Opaklık"></label>',
    '<button type="button" data-act="click">Tıklama geçişi</button>',
    '<button type="button" class="mz-win" data-act="minimize" hidden aria-label="Küçült">—</button>',
    '<button type="button" class="mz-win mz-close" data-act="close" hidden aria-label="Kapat">×</button>'
  ].join('');
  bar.addEventListener('click', event => {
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
}

function isStrip() {
  return document.documentElement.classList.contains('mz-strip');
}

/** Height of everything the strip shows; main.js resizes the window to it (height only). */
function reportFit() {
  if (isMini()) {
    const panel = document.getElementById('mz-mini');
    if (!panel) return;
    const height = Math.ceil(panel.getBoundingClientRect().bottom + 2);
    if (height >= 48) send('fit', { height });
    return;
  }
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


function isMini() {
  return document.documentElement.classList.contains('mz-mini');
}

// <mini-rows>
/** Pure: raw card facts read from the site's DOM -> rows sorted by next spawn. */
function miniRows(raw) {
  function parseRem(text) {
    const m = /^(?:(\d+):)?(\d{1,3}):(\d{2})$/.exec(String(text == null ? '' : text).trim());
    if (!m) return null;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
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
      state: secs == null ? '' : state
    };
  }).filter(row => row.c > 0);
  rows.sort((a, b) => {
    if ((a.secs == null) !== (b.secs == null)) return a.secs == null ? 1 : -1;
    if (a.secs !== b.secs) return (a.secs || 0) - (b.secs || 0);
    return a.c - b.c;
  });
  return rows;
}
// </mini-rows>

/** Read-only: countdown, next time and state classes of the site's own cards. */
function readCards() {
  return Array.from(document.querySelectorAll('#grid .card')).map(card => {
    const rem = card.querySelector('.rem');
    const at = card.querySelector('.at');
    return {
      id: card.id,
      rem: rem ? rem.textContent : '',
      at: at ? at.textContent : '',
      cls: card.className
    };
  });
}

let miniObserver = null;
let miniQueued = false;
let miniResize = null;

function renderMini() {
  const panel = document.getElementById('mz-mini');
  if (!panel) return;
  const list = panel.querySelector('.mz-mini-list');
  const rows = miniRows(readCards());
  const nodes = rows.map(row => {
    const el = document.createElement('div');
    el.className = 'mz-mini-row' + (row.state ? ' ' + row.state : '') + (row.secs == null ? ' empty' : '');
    el.style.setProperty('--cc', 'var(--c' + row.c + ')');
    const tag = document.createElement('b');
    tag.textContent = 'CH' + row.c;
    const rem = document.createElement('span');
    rem.className = 'mz-mini-rem';
    rem.textContent = row.rem;
    const at = document.createElement('span');
    at.className = 'mz-mini-at';
    at.textContent = row.at;
    el.append(tag, rem, at);
    return el;
  });
  list.replaceChildren(...nodes);
}

function queueMini() {
  if (miniQueued) return;
  miniQueued = true;
  requestAnimationFrame(() => {
    miniQueued = false;
    renderMini();
  });
}

function ensureMini() {
  if (document.getElementById('mz-mini')) {
    queueMini();
    return;
  }
  const panel = document.createElement('div');
  panel.id = 'mz-mini';
  panel.innerHTML = '<div class="mz-mini-handle" title="Sürükle">&#8942;&#8942;&#8942; SIRA &#8942;&#8942;&#8942;</div><div class="mz-mini-list"></div>';
  const handle = panel.querySelector('.mz-mini-handle');
  // With click-through on, the window only becomes clickable while the pointer is on the handle.
  handle.addEventListener('mouseenter', () => send('mini-hover', { over: true }));
  handle.addEventListener('mouseleave', () => send('mini-hover', { over: false }));
  handle.addEventListener('mousedown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    send('mini-drag', { phase: 'start' });
    const stop = () => {
      window.removeEventListener('mouseup', stop, true);
      window.removeEventListener('blur', stop, true);
      send('mini-drag', { phase: 'end' });
    };
    window.addEventListener('mouseup', stop, true);
    window.addEventListener('blur', stop, true);
  });
  document.documentElement.appendChild(panel);
  renderMini();
  const grid = document.getElementById('grid');
  if (grid && typeof MutationObserver === 'function') {
    miniObserver = new MutationObserver(queueMini);
    miniObserver.observe(grid, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  }
  if (typeof ResizeObserver === 'function') {
    miniResize = new ResizeObserver(queueFit);
    miniResize.observe(panel);
  }
  requestAnimationFrame(() => requestAnimationFrame(reportFit));
}

function removeMini() {
  const panel = document.getElementById('mz-mini');
  if (panel) panel.remove();
  if (miniObserver) { miniObserver.disconnect(); miniObserver = null; }
  if (miniResize) { miniResize.disconnect(); miniResize = null; }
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
  document.documentElement.classList.toggle('mz-mini', chrome.mode === 'mini');
  document.documentElement.dataset.mzMode = chrome.mode || 'normal';
  applyCss(chrome.css || '');
  paintBar(chrome);
  wireTyping();
  if (chrome.mode === 'mini') ensureMini();
  else removeMini();
  if (strip) {
    watchFit();
    requestAnimationFrame(() => requestAnimationFrame(reportFit));
  }
}

function reportRoom() {
  if (location.hostname !== 'burakkbatkal.github.io') return;
  const room = new URLSearchParams(location.search).get('oda') || 'genel';
  ipcRenderer.send('mz-room', room);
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
