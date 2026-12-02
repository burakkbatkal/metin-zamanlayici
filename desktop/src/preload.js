'use strict';

const { ipcRenderer } = require('electron');

const LABELS = {
  normal: 'Normal',
  compact: 'Kompakt şerit',
  frameless: 'Çerçevesiz mini',
  transparent: 'Yarı saydam'
};

let chrome = null;
let domReady = false;

function isLiveSite() {
  return location.hostname === 'burakkbatkal.github.io';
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

function sendAction(act) {
  ipcRenderer.send('mz-window', act);
}

function ensureDragBar(opts) {
  const frameless = opts.mode === 'frameless' || opts.mode === 'transparent';
  document.documentElement.classList.toggle('mz-frameless', frameless);
  let bar = document.getElementById('mz-dragbar');
  if (!frameless) {
    if (bar) bar.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'mz-dragbar';
    bar.innerHTML = [
      '<span class="mz-title">Metin Zamanlayıcı</span>',
      '<span class="mz-mode"></span>',
      '<span class="mz-op" hidden></span>',
      '<span class="mz-spacer"></span>',
      '<button type="button" data-act="menu">Görünüm</button>',
      '<button type="button" data-act="top">Üstte</button>',
      '<button type="button" data-act="minimize" aria-label="Küçült">—</button>',
      '<button type="button" class="mz-close" data-act="close" aria-label="Kapat">×</button>'
    ].join('');
    bar.addEventListener('click', event => {
      const button = event.target.closest('[data-act]');
      if (!button) return;
      event.preventDefault();
      sendAction(button.dataset.act);
    });
    document.documentElement.appendChild(bar);
  }
  const mode = bar.querySelector('.mz-mode');
  if (mode) mode.textContent = opts.label || LABELS[opts.mode] || '';
  const opacity = bar.querySelector('.mz-op');
  if (opacity) {
    const show = opts.mode === 'transparent';
    opacity.hidden = !show;
    opacity.textContent = show ? Math.round((opts.opacity || 0.75) * 100) + '%' : '';
  }
  const pin = bar.querySelector('[data-act="top"]');
  if (pin) pin.classList.toggle('mz-on', !!opts.alwaysOnTop);
}

function apply(opts) {
  chrome = opts || chrome;
  if (!chrome || !domReady || !isLiveSite()) return;
  document.documentElement.classList.toggle('mz-compact', chrome.mode === 'compact');
  document.documentElement.dataset.mzMode = chrome.mode || 'normal';
  applyCss(chrome.css || '');
  ensureDragBar(chrome);
}

function reportRoom() {
  if (!isLiveSite()) return;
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
  if (location.protocol === 'file:') {
    wireOffline();
    return;
  }
  reportRoom();
  apply(chrome);
  ipcRenderer.send('mz-hello');
}

ipcRenderer.on('mz-chrome', (_event, payload) => apply(payload));

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
