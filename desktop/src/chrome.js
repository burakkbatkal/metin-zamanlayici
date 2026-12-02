'use strict';

const { MODES } = require('./logic');

/*
 * Kompakt şerit and Çerçevesiz mini.
 * The strip shows the site's own elements (countdowns, time boxes, Şimdi çıktı / Tuttu,
 * Geri al, Hepsi çıktı, Bakım, Kayıtlar), only smaller. The page keeps all the logic
 * and the shared-data calls; nothing here talks to the database.
 */
const STRIP_CSS = `
/* Strip look: change sizes here, the rules below only use these.
   Colours come from the site: --cc is each card's own channel colour. */
html.mz-strip {
  --mz-bg: #0b0907;
  --mz-ch-size: 13px;
  --mz-count-size: 32px;
  --mz-time-size: 21px;
  --mz-time-height: 34px;
  --mz-time-weight: 900;
  --mz-btn-size: 13px;
  --mz-small-size: 12px;
  --mz-text: #fff6d8;
}
html.mz-strip, html.mz-strip body {
  background: var(--mz-bg) !important;
  overflow: hidden !important;
}
html.mz-strip main {
  max-width: none !important;
  min-height: 0 !important;
  padding: 5px 6px 6px !important;
  display: flex !important;
  flex-wrap: wrap !important;
  align-items: center !important;
  gap: 4px 6px !important;
}
html.mz-strip.mz-bar-collapsed main { padding-right: 30px !important; }
html.mz-strip .orn,
html.mz-strip .help,
html.mz-strip #sync,
html.mz-strip #who,
html.mz-strip .coords,
html.mz-strip .set,
html.mz-strip .maint-hint,
html.mz-strip .at,
html.mz-strip .hdr h1,
html.mz-strip .pres-btn,
html.mz-strip .pres-count,
html.mz-strip .hepsi-note { display: none !important; }

/* Top line: Bakım button and the next channel. */
html.mz-strip .hdr {
  display: flex !important;
  order: 1;
  flex: 0 0 auto;
  margin: 0 !important;
}
html.mz-strip .pres { display: flex !important; gap: 0 !important; }
html.mz-strip .maint-btn {
  padding: 2px 10px !important;
  font-size: var(--mz-small-size) !important;
  font-weight: 700 !important;
  line-height: 1.2 !important;
  color: #fff8e6 !important;
}
html.mz-strip #next {
  display: flex !important;
  flex-wrap: wrap !important;
  align-items: center !important;
  gap: 2px 10px !important;
  order: 2;
  flex: 1 1 0;
  min-width: 0;
  margin: 0 !important;
  padding: 2px 8px !important;
  font-size: 13px !important;
  line-height: 1.25 !important;
  border-radius: 8px !important;
  overflow: hidden;
}
html.mz-strip #next > span { white-space: nowrap; }
html.mz-strip #next .ord {
  display: inline !important;
  font-size: 12px !important;
  line-height: 1.25 !important;
}
html.mz-strip .hepsi-wrap.show {
  display: flex !important;
  order: 3;
  flex: 1 1 100%;
  align-items: center;
  gap: 6px;
  margin: 0 !important;
  padding: 3px 8px !important;
  border-radius: 8px !important;
}
html.mz-strip .hepsi-btn {
  flex: 1 1 auto;
  width: auto !important;
  max-width: none !important;
  padding: 3px 8px !important;
  font-size: var(--mz-btn-size) !important;
}
html.mz-strip .hepsi-undo.show { display: inline-block !important; margin: 0 !important; }

/* Channel cards keep the site's colours, glow, and soon / urgent pulse. */
html.mz-strip .grid {
  order: 4;
  flex: 1 1 100%;
  grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
  gap: 8px !important;
}
html.mz-strip .card {
  padding: 3px 6px 5px !important;
  border-radius: 8px !important;
}
html.mz-strip .top { justify-content: flex-start !important; margin: 0 !important; }
html.mz-strip .top b {
  font-size: var(--mz-ch-size) !important;
  font-weight: 800 !important;
  line-height: 1.1 !important;
  padding: 1px 7px !important;
  color: #120f0c !important;
  opacity: 1 !important;
}
html.mz-strip .rem {
  font-size: var(--mz-count-size) !important;
  font-weight: 800 !important;
  line-height: 1 !important;
  margin: 1px 0 3px !important;
  text-align: center !important;
  opacity: 1 !important;
}
html.mz-strip .bar { margin: 2px 0 5px !important; }
html.mz-strip input[type="time"] {
  display: block !important;
  width: 100% !important;
  margin: 0 0 4px !important;
  padding: 1px 2px !important;
  height: var(--mz-time-height) !important;
  font-size: var(--mz-time-size) !important;
  font-weight: var(--mz-time-weight) !important;
  font-variant-numeric: tabular-nums !important;
  line-height: 1 !important;
  text-align: center !important;
  color: var(--cc) !important;
  -webkit-text-fill-color: var(--cc) !important;
  text-shadow: 0 0 10px color-mix(in srgb, var(--cc) 45%, transparent) !important;
  background: color-mix(in srgb, var(--cc) 8%, #000) !important;
  border: 1px solid var(--cc) !important;
  border-radius: 4px !important;
  opacity: 1 !important;
  color-scheme: dark;
}
html.mz-strip input[type="time"]::-webkit-datetime-edit,
html.mz-strip input[type="time"]::-webkit-datetime-edit-fields-wrapper,
html.mz-strip input[type="time"]::-webkit-datetime-edit-hour-field,
html.mz-strip input[type="time"]::-webkit-datetime-edit-minute-field,
html.mz-strip input[type="time"]::-webkit-datetime-edit-second-field,
html.mz-strip input[type="time"]::-webkit-datetime-edit-text {
  font-weight: var(--mz-time-weight) !important;
  color: var(--cc) !important;
}

/* Şimdi çıktı (gold) and Tuttu always visible, styled by the site's own button rules. */
html.mz-strip .row {
  display: flex !important;
  gap: 4px !important;
  margin: 0 !important;
}
html.mz-strip .row button {
  flex: 1 1 0 !important;
  min-width: 0;
  padding: 4px 2px !important;
  font-size: var(--mz-btn-size) !important;
  line-height: 1.15 !important;
  opacity: 1 !important;
  white-space: nowrap !important;
}
html.mz-strip .undo {
  margin: 3px auto 0 !important;
  padding: 2px 8px !important;
  font-size: var(--mz-small-size) !important;
}

/* Kayıtlar: closed by default; opening it also shows the measured interval and resizes the strip. */
html.mz-strip .lgd { margin-top: 3px !important; }
html.mz-strip .lgd summary {
  font-size: var(--mz-small-size) !important;
  line-height: 1.2 !important;
  color: #d9c9a3 !important;
}
html.mz-strip .log {
  max-height: 84px !important;
  margin-top: 3px !important;
  padding-top: 3px !important;
  font-size: var(--mz-small-size) !important;
  line-height: 1.3 !important;
  color: #d9c9a3 !important;
}
html.mz-strip .cal { display: none !important; }
html.mz-strip .card:has(.lgd[open]) .cal {
  display: block !important;
  margin: 3px 0 0 !important;
  font-size: var(--mz-small-size) !important;
  line-height: 1.25 !important;
}
html.mz-strip #toast {
  font-size: 13px !important;
  font-weight: 700 !important;
  color: var(--mz-text) !important;
}
/* Bakım confirmation has to fit a short window. */
html.mz-strip .modal-box { padding: 8px 12px 10px !important; max-width: 420px !important; }
html.mz-strip .modal-box p { margin: 0 0 4px !important; font-size: 13px !important; }
html.mz-strip .modal-note { display: none !important; }
html.mz-strip .modal-row { margin-top: 6px !important; }
`;

/*
 * Mini sıra: a small see-through list (CH order with countdowns) for the lower-left of
 * a windowed game. The site stays loaded but hidden; preload.js reads its countdown
 * elements (read-only) and draws #mz-mini. Sounds and notifications stay the site's.
 */
const MINI_CSS = `
html.mz-mini, html.mz-mini body {
  background: transparent !important;
  overflow: hidden !important;
}
html.mz-mini main,
html.mz-mini .modal,
html.mz-mini #mz-bar,
html.mz-mini #mz-tab { display: none !important; }
#mz-mini {
  position: fixed;
  top: 0; left: 0; right: 0;
  box-sizing: border-box;
  padding: 0 6px 5px;
  background: rgba(12, 9, 7, 0.5);
  border: 1px solid rgba(243, 212, 138, 0.4);
  border-radius: 8px;
  color: #fff6d8;
  font: 700 13px/1.2 "Segoe UI", "Alegreya Sans", sans-serif;
  user-select: none;
  overflow: hidden;
}
#mz-mini .mz-mini-handle {
  height: 14px;
  margin: 0 -6px 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 9px;
  letter-spacing: .18em;
  color: rgba(243, 212, 138, 0.85);
  background: rgba(243, 212, 138, 0.12);
  cursor: move;
}
#mz-mini .mz-mini-handle:hover { background: rgba(243, 212, 138, 0.28); }
#mz-mini .mz-mini-row {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 22px;
  padding: 0 4px;
  margin-top: 1px;
  border-radius: 5px;
  border-left: 3px solid var(--cc);
}
#mz-mini .mz-mini-row b {
  flex: 0 0 auto;
  min-width: 34px;
  padding: 0 4px;
  text-align: center;
  font-size: 11px;
  font-weight: 800;
  color: #120f0c;
  background: var(--cc);
  border-radius: 3px;
}
#mz-mini .mz-mini-rem {
  flex: 1 1 auto;
  font-size: 19px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: var(--cc);
  text-shadow: 0 0 8px color-mix(in srgb, var(--cc) 55%, transparent), 0 1px 2px #000;
}
#mz-mini .mz-mini-at {
  flex: 0 0 auto;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: rgba(239, 230, 210, 0.75);
  text-shadow: 0 1px 2px #000;
}
#mz-mini .mz-mini-row.empty { opacity: .45; }
#mz-mini .mz-mini-row.soon {
  background: color-mix(in srgb, var(--cc) 20%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--cc) 70%, transparent);
}
#mz-mini .mz-mini-row.urgent {
  background: color-mix(in srgb, var(--cc) 28%, transparent);
  animation: mz-mini-pulse .8s ease-in-out infinite alternate;
}
@keyframes mz-mini-pulse {
  from { box-shadow: 0 0 0 1px var(--cc), 0 0 6px color-mix(in srgb, var(--cc) 40%, transparent); }
  to   { box-shadow: 0 0 0 2px var(--cc), 0 0 16px color-mix(in srgb, var(--cc) 80%, transparent); }
}
`;

const BAR_CSS = `
#mz-bar, #mz-tab {
  position: fixed;
  z-index: 60;
  box-sizing: border-box;
  font: 800 14px/1 "Segoe UI", "Alegreya Sans", sans-serif;
  user-select: none;
}
#mz-bar {
  top: 0; left: 0; right: 0;
  height: 36px;
  display: none;
  align-items: center;
  gap: 4px;
  padding: 0 6px;
  background: #120f0c;
  border-bottom: 1px solid #f3d48a;
  color: #fff6d8;
  overflow-x: auto;
  overflow-y: hidden;
}
html.mz-bar-open #mz-bar { display: flex; }
#mz-bar button, #mz-tab button {
  appearance: none;
  flex: 0 0 auto;
  height: 28px;
  padding: 0 8px;
  border: 1px solid #f3d48a;
  border-radius: 4px;
  background: #2a241c;
  color: #fff6d8;
  font: inherit;
  font-weight: 800;
  cursor: pointer;
  white-space: nowrap;
  opacity: 1;
}
#mz-bar button:hover, #mz-tab button:hover { background: #4e3814; color: #fff; }
#mz-bar button.mz-on { background: #6b4e16; border-color: #ffe7a3; color: #fff8e0; }
#mz-bar .mz-opacity {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
  color: #fff6d8;
  white-space: nowrap;
}
#mz-bar .mz-opacity[hidden] { display: none; }
#mz-bar input[type="range"] {
  width: 72px;
  height: 16px;
  margin: 0;
  accent-color: #d4a74a;
  cursor: pointer;
}
#mz-bar .mz-win { padding: 0 6px; }
#mz-bar .mz-close:hover { background: #6b2a2a; border-color: #a44; color: white; }
#mz-tab {
  top: 3px;
  right: 3px;
  display: none;
  align-items: center;
  gap: 2px;
  height: 22px;
}
html.mz-bar-collapsed #mz-tab { display: flex; }
#mz-tab button {
  width: 22px;
  height: 22px;
  padding: 0;
  background: #120f0c;
  color: #fff6d8;
  border: 1px solid #ffe7a3;
}
#mz-tab .mz-grip {
  width: 10px;
  height: 22px;
  border-radius: 3px;
  background: #f3d48a;
  opacity: 1;
}
html.mz-frameless #mz-bar,
html.mz-frameless #mz-tab .mz-grip { -webkit-app-region: drag; }
html.mz-frameless #mz-bar button,
html.mz-frameless #mz-bar label,
html.mz-frameless #mz-bar input,
html.mz-frameless #mz-tab button { -webkit-app-region: no-drag; }
`;

function isStripMode(mode) {
  return mode === 'compact' || mode === 'frameless';
}

function cssFor(mode) {
  const extra = (isStripMode(mode) ? STRIP_CSS : '') + (mode === 'mini' ? MINI_CSS : '');
  // After the strip padding shorthand, so an open bar does not cover the cards.
  return BAR_CSS + extra + `
html.mz-bar-open main { padding-top: 40px !important; }
html.mz-bar-open.mz-strip main { padding-top: 40px !important; }
`;
}

function modeLabel(mode) {
  const found = MODES.find(item => item.id === mode);
  return found ? found.label : 'Normal';
}

module.exports = { STRIP_CSS, MINI_CSS, BAR_CSS, cssFor, modeLabel, isStripMode };
