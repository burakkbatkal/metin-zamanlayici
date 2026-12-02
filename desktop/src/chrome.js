'use strict';

const { MODES } = require('./logic');

const COMPACT_CSS = `
html.mz-compact, html.mz-compact body { background: #0b0907 !important; overflow: auto !important; }
html.mz-compact main {
  max-width: none !important;
  min-height: 0 !important;
  padding: 2px 4px 4px !important;
}
html.mz-compact .hdr,
html.mz-compact .orn,
html.mz-compact .help,
html.mz-compact #sync,
html.mz-compact #who,
html.mz-compact .coords,
html.mz-compact .set,
html.mz-compact .lgd,
html.mz-compact .log,
html.mz-compact .cal,
html.mz-compact .maint-hint { display: none !important; }
html.mz-compact #next {
  margin: 0 0 3px !important;
  padding: 2px 8px !important;
  font-size: .74rem !important;
  border-radius: 6px !important;
  flex-wrap: nowrap !important;
  gap: 6px !important;
}
html.mz-compact #next .ord { display: none !important; }
html.mz-compact #hepsiWrap { margin: 0 0 3px !important; padding: 4px 8px !important; }
html.mz-compact #hepsiWrap .hepsi-note { display: none !important; }
html.mz-compact #hepsiWrap .hepsi-btn { padding: 4px 8px !important; font-size: .85rem !important; }
html.mz-compact .grid {
  grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
  gap: 4px !important;
}
html.mz-compact .card { padding: 3px 5px 4px !important; border-radius: 8px !important; }
html.mz-compact .top b { font-size: .72rem !important; padding: 0 5px !important; }
html.mz-compact .at { font-size: .62rem !important; }
html.mz-compact .rem { font-size: 1.22rem !important; margin: 0 !important; line-height: 1.05 !important; }
html.mz-compact .bar { margin: 1px 0 3px !important; }
html.mz-compact input[type="time"] {
  padding: 1px 2px !important;
  margin: 0 0 3px !important;
  font-size: .72rem !important;
}
html.mz-compact .row { gap: 3px !important; }
html.mz-compact .row button {
  padding: 2px 2px !important;
  font-size: .66rem !important;
  white-space: nowrap !important;
}
html.mz-compact .undo { margin-top: 2px !important; padding: 1px 6px !important; font-size: .66rem !important; }
html.mz-compact #toast { bottom: 4px !important; padding: 4px 8px !important; font-size: .75rem !important; }
`;

const BAR_CSS = `
#mz-bar, #mz-tab {
  position: fixed;
  z-index: 60;
  box-sizing: border-box;
  font: 600 11px/1 "Segoe UI", "Alegreya Sans", sans-serif;
  user-select: none;
}
#mz-bar {
  top: 0; left: 0; right: 0;
  height: 28px;
  display: none;
  align-items: center;
  gap: 4px;
  padding: 0 4px;
  background: linear-gradient(180deg, rgba(58,47,32,.96), rgba(18,15,12,.94));
  border-bottom: 1px solid #6b5532;
  color: #f3d48a;
  overflow-x: auto;
  overflow-y: hidden;
}
html.mz-bar-open #mz-bar { display: flex; }
#mz-bar button, #mz-tab button {
  appearance: none;
  flex: 0 0 auto;
  height: 22px;
  padding: 0 7px;
  border: 1px solid #5c4a2d;
  border-radius: 4px;
  background: #241e15;
  color: #ead9b3;
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}
#mz-bar button:hover, #mz-tab button:hover { border-color: #d4a74a; color: #fff3d0; }
#mz-bar button.mz-on { background: #4e3814; border-color: #d4a74a; color: #fff1c4; }
#mz-bar .mz-opacity {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
  color: #a8987a;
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
  top: 4px;
  right: 4px;
  display: none;
  align-items: center;
  gap: 2px;
  height: 22px;
}
html.mz-bar-collapsed #mz-tab { display: flex; }
#mz-tab .mz-grip {
  width: 10px;
  height: 22px;
  border-radius: 3px;
  background: repeating-linear-gradient(180deg, #d4a74a 0 2px, transparent 2px 4px);
  opacity: .7;
}
html.mz-frameless #mz-bar,
html.mz-frameless #mz-tab .mz-grip { -webkit-app-region: drag; }
html.mz-frameless #mz-bar button,
html.mz-frameless #mz-bar label,
html.mz-frameless #mz-bar input,
html.mz-frameless #mz-tab button { -webkit-app-region: no-drag; }
`;

function cssFor(mode) {
  const extra = mode === 'compact' ? COMPACT_CSS : '';
  // After the compact shorthand padding, so the bar does not cover the cards.
  return BAR_CSS + extra + `
html.mz-bar-open main { padding-top: 32px !important; }
html.mz-bar-open.mz-compact main { padding-top: 28px !important; }
`;
}

function modeLabel(mode) {
  const found = MODES.find(item => item.id === mode);
  return found ? found.label : 'Normal';
}

module.exports = { COMPACT_CSS, BAR_CSS, cssFor, modeLabel };
