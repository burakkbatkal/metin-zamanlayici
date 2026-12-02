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
  const showOpacity = opts.mode === 'transparent';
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

const REVEAL_MS = 4000;
const hideTimers = new Map();

function isStrip() {
  return document.documentElement.classList.contains('mz-strip');
}

function reportFit() {
  if (!isStrip()) return;
  const grid = document.getElementById('grid');
  if (!grid || !grid.children.length) return;
  const bottom = Math.ceil(grid.getBoundingClientRect().bottom + 4);
  if (bottom < 48) return;
  send('fit', { height: bottom });
}

function scheduleHide(card, ms) {
  const id = card.id || 'card';
  clearTimeout(hideTimers.get(id));
  hideTimers.set(id, setTimeout(() => {
    card.classList.remove('mz-reveal');
    requestAnimationFrame(reportFit);
  }, ms));
}

function ensureNormalButtons() {
  document.querySelectorAll('#grid .card').forEach(card => {
    const row = card.querySelector('.row');
    if (!row || row.querySelector('.mz-normal')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mz-normal';
    button.textContent = 'Normal';
    button.addEventListener('click', event => {
      event.stopPropagation();
      send('mode', { mode: 'normal' });
    });
    row.appendChild(button);
  });
}

function wireStripClicks() {
  if (document.documentElement.dataset.mzStripWired) return;
  document.documentElement.dataset.mzStripWired = '1';
  document.addEventListener('click', event => {
    if (!isStrip()) return;
    const card = event.target.closest('#grid .card');
    if (!card) return;
    if (event.target.closest('.mz-normal')) return;
    if (event.target.closest('button')) {
      scheduleHide(card, 700);
      return;
    }
    if (event.target.closest('input')) return;
    document.querySelectorAll('#grid .card.mz-reveal').forEach(other => {
      if (other !== card) other.classList.remove('mz-reveal');
    });
    card.classList.add('mz-reveal');
    scheduleHide(card, REVEAL_MS);
    requestAnimationFrame(reportFit);
  }, true);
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
  if (strip) {
    ensureNormalButtons();
    wireStripClicks();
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
