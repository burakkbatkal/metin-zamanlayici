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

const FRAMELESS_CSS = `
html.mz-frameless, html.mz-frameless body { background: #0b0907 !important; }
html.mz-frameless main { padding-top: 38px !important; }
#mz-dragbar {
  position: fixed;
  top: 0; left: 0; right: 0;
  height: 30px;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 6px 0 10px;
  background: linear-gradient(180deg, #3a2f20, #1a1612);
  border-bottom: 1px solid #6b5532;
  color: #f3d48a;
  font: 600 12px/1 "Segoe UI", "Alegreya Sans", sans-serif;
  -webkit-app-region: drag;
  user-select: none;
  box-sizing: border-box;
}
#mz-dragbar * { box-sizing: border-box; }
#mz-dragbar button {
  -webkit-app-region: no-drag;
  appearance: none;
  border: 1px solid #5c4a2d;
  background: #241e15;
  color: #ead9b3;
  border-radius: 4px;
  height: 22px;
  padding: 0 8px;
  font: inherit;
  cursor: pointer;
}
#mz-dragbar button:hover { border-color: #d4a74a; color: #fff3d0; }
#mz-dragbar .mz-spacer { flex: 1; height: 100%; -webkit-app-region: drag; }
#mz-dragbar .mz-mode { color: #a8987a; font-weight: 500; }
#mz-dragbar .mz-op { font-variant-numeric: tabular-nums; color: #f3d48a; }
#mz-dragbar .mz-on { background: #4e3814; border-color: #d4a74a; color: #fff1c4; }
#mz-dragbar .mz-close:hover { background: #6b2a2a; border-color: #a44; color: white; }
`;

function cssFor(mode) {
  if (mode === 'compact') return COMPACT_CSS;
  if (mode === 'frameless' || mode === 'transparent') return FRAMELESS_CSS;
  return '';
}

function modeLabel(mode) {
  const found = MODES.find(item => item.id === mode);
  return found ? found.label : 'Normal';
}

module.exports = { COMPACT_CSS, FRAMELESS_CSS, cssFor, modeLabel };
