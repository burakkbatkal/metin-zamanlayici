'use strict';

const { MODES } = require('./logic');

/* Kompakt şerit and Çerçevesiz mini: four countdowns only. */
const STRIP_CSS = `
html.mz-strip, html.mz-strip body {
  background: #0b0907 !important;
  overflow: hidden !important;
}
html.mz-strip main {
  max-width: none !important;
  min-height: 0 !important;
  padding: 3px 4px 4px !important;
}
html.mz-strip.mz-bar-collapsed main { padding-right: 30px !important; }
html.mz-strip .hdr,
html.mz-strip .orn,
html.mz-strip .help,
html.mz-strip #sync,
html.mz-strip #who,
html.mz-strip .coords,
html.mz-strip .set,
html.mz-strip .lgd,
html.mz-strip .log,
html.mz-strip .cal,
html.mz-strip .maint-hint,
html.mz-strip #next,
html.mz-strip #hepsiWrap,
html.mz-strip .at,
html.mz-strip .bar,
html.mz-strip .undo { display: none !important; }
html.mz-strip .grid {
  grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
  gap: 6px !important;
}
html.mz-strip .card {
  padding: 3px 6px 4px !important;
  border-radius: 8px !important;
  background: #100e0c !important;
  box-shadow: none !important;
  cursor: pointer;
}
html.mz-strip .card:before { display: none !important; }
html.mz-strip .top { justify-content: flex-start !important; margin: 0 !important; }
html.mz-strip .top b {
  font-size: 13px !important;
  font-weight: 800 !important;
  line-height: 1.1 !important;
  padding: 1px 7px !important;
  color: #120f0c !important;
  opacity: 1 !important;
}
html.mz-strip .rem {
  font-size: 32px !important;
  font-weight: 800 !important;
  line-height: 1 !important;
  margin: 1px 0 3px !important;
  text-align: center !important;
  opacity: 1 !important;
  color: var(--cc) !important;
  -webkit-text-fill-color: var(--cc) !important;
  text-shadow: none !important;
}
html.mz-strip input[type="time"] {
  display: block !important;
  width: 100% !important;
  margin: 0 !important;
  padding: 1px 2px !important;
  height: 24px !important;
  font-size: 15px !important;
  font-weight: 800 !important;
  line-height: 1 !important;
  text-align: center !important;
  color: #fff6d8 !important;
  -webkit-text-fill-color: #fff6d8 !important;
  background: #000 !important;
  border: 1px solid #e6c56a !important;
  border-radius: 4px !important;
  opacity: 1 !important;
  color-scheme: dark;
}
html.mz-strip .row { display: none !important; }
html.mz-strip .card.mz-reveal .row {
  display: flex !important;
  gap: 3px !important;
  margin-top: 4px !important;
}
html.mz-strip .row button,
html.mz-strip .mz-normal {
  flex: 1 1 auto !important;
  padding: 3px 2px !important;
  font-size: 12px !important;
  font-weight: 800 !important;
  line-height: 1.1 !important;
  color: #fff8e6 !important;
  background: #3a2a12 !important;
  border: 1px solid #f3d48a !important;
  border-radius: 4px !important;
  opacity: 1 !important;
  white-space: nowrap !important;
}
html.mz-strip #toast {
  font-size: 13px !important;
  font-weight: 700 !important;
  color: #fff6d8 !important;
  background: #1a1612 !important;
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
  const extra = isStripMode(mode) ? STRIP_CSS : '';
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

module.exports = { STRIP_CSS, BAR_CSS, cssFor, modeLabel, isStripMode };
