'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const logic = require('../src/logic');
const { cssFor } = require('../src/chrome');

test('site url keeps the project path and room', () => {
  const url = logic.buildSiteUrl(logic.SITE_URL, 'Oda 1!');
  assert.equal(url, 'https://burakkbatkal.github.io/metin-zamanlayici/?oda=Oda1');
  assert.equal(logic.roomFromUrl(url), 'Oda1');
  assert.equal(logic.sanitizeRoom('genel'), 'genel');
  assert.equal(logic.sanitizeRoom(''), '');
  assert.equal(logic.buildSiteUrl(logic.SITE_URL, ''), 'https://burakkbatkal.github.io/metin-zamanlayici/');
});

test('room comes from argv without touching the site', () => {
  assert.equal(logic.roomFromArgv(['app.exe', '--oda=alfa']), 'alfa');
  assert.equal(logic.roomFromArgv(['app.exe', '--oda', 'beta']), 'beta');
  assert.equal(logic.roomFromArgv(['app.exe', 'https://burakkbatkal.github.io/metin-zamanlayici/?oda=grup']), 'grup');
});

test('only the timer origin is in-app', () => {
  assert.equal(logic.isSiteUrl('https://burakkbatkal.github.io/metin-zamanlayici/?oda=x'), true);
  assert.equal(logic.isSiteUrl('https://burakkbatkal.github.io/metin-zamanlayici/index.html'), true);
  assert.equal(logic.isSiteUrl('https://example.com/'), false);
  assert.equal(logic.isSiteUrl('https://github.com/burakkbatkal/metin-zamanlayici'), false);
});

test('content marker changes when the page changes and ignores the probe query', () => {
  const a = logic.contentMarker('<small>v7.8</small>');
  const b = logic.contentMarker('<small>v7.8</small>');
  const c = logic.contentMarker('<small>v7.9</small>');
  assert.equal(a, b);
  assert.notEqual(a, c);
  const probe = new URL(logic.probeUrl(logic.SITE_URL, 123));
  assert.equal(probe.searchParams.get('mz-probe'), '123');
  assert.equal(probe.origin + probe.pathname, 'https://burakkbatkal.github.io/metin-zamanlayici/');
});

test('offline page is for real network failures only', () => {
  assert.equal(logic.shouldShowOffline(-106, true), true);
  assert.equal(logic.shouldShowOffline(-105, true), true);
  assert.equal(logic.shouldShowOffline(-3, true), false);
  assert.equal(logic.shouldShowOffline(-106, false), false);
});

test('opacity stays between 30 and 100 and defaults to 75', () => {
  assert.equal(logic.clampOpacity(undefined), 0.75);
  assert.equal(logic.clampOpacity(0.1), 0.3);
  assert.equal(logic.clampOpacity(2), 1);
  assert.equal(logic.stepOpacity(0.75, 0.05), 0.8);
  assert.equal(logic.stepOpacity(1, 0.05), 1);
  assert.equal(logic.stepOpacity(0.3, -0.05), 0.3);
});

test('compact strip snaps to the top-right at half width and about 230px', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const box = logic.compactBounds(area, null);
  assert.deepEqual(box, { x: 960, y: 0, width: 960, height: 230 });
  const resized = logic.compactBounds(area, { width: 800, height: 120 });
  assert.deepEqual(resized, { x: 1120, y: 0, width: 800, height: 120 });
  const kept = logic.compactBounds(area, { width: 800, height: 220 });
  assert.equal(kept.height, 220);
  const tooTall = logic.compactBounds(area, { width: 800, height: 500 });
  assert.equal(tooTall.width, 800);
  assert.equal(tooTall.height, 230);
});

test('saved bounds are restored only when still on a display', () => {
  const areas = [{ x: 0, y: 0, width: 1920, height: 1040 }];
  assert.equal(logic.isBoundsOnScreen({ x: 1400, y: 0, width: 500, height: 200 }, areas), true);
  assert.equal(logic.isBoundsOnScreen({ x: 4000, y: 0, width: 500, height: 200 }, areas), false);
  assert.equal(logic.isBoundsOnScreen(null, areas), false);
});

test('state keeps the last room and rejects unknown modes', () => {
  const state = logic.normalizeState({
    mode: 'nope',
    room: 'oda 9',
    opacity: 0.5,
    clickThrough: true,
    bounds: { compact: { x: 1, y: 2, width: 900, height: 200 } }
  });
  assert.equal(state.mode, 'normal');
  assert.equal(state.room, 'oda9');
  assert.equal(state.opacity, 0.5);
  assert.equal(state.clickThrough, true);
  assert.equal(state.barCollapsed, false);
  assert.deepEqual(state.bounds.compact, { x: 1, y: 2, width: 900, height: 200 });
  assert.equal(state.bounds.normal, null);
});

test('compact css hides chrome and keeps the channel grid', () => {
  const css = cssFor('compact');
  for (const selector of ['.hdr', '.help', '.set', '.coords', '.lgd', '.log', '#sync', '#who']) {
    assert.match(css, new RegExp(selector.replace(/[.#]/g, '\\$&')));
  }
  assert.match(css, /display:\s*none/);
  assert.match(css, /repeat\(4,/);
  assert.match(css, /#next/);
  assert.match(css, /\.at/);
  assert.match(css, /\.row \{\s*display:\s*flex/);
  assert.doesNotMatch(css, /\.row \{ display:\s*none/);
  assert.match(css, /--mz-count-size: 32px/);
  assert.match(css, /#fff6d8/);
  const mini = cssFor('frameless');
  assert.match(mini, /mz-strip/);
  assert.match(mini, /#next/);
  assert.match(mini, /-webkit-app-region:\s*drag/);
  assert.match(cssFor('normal'), /#mz-bar/);
  assert.match(cssFor('transparent'), /#mz-bar/);
  assert.doesNotMatch(cssFor('transparent'), /mz-strip \.rem/);
  assert.match(cssFor('compact'), /mz-bar-open main/);
});

test('update notification text is the Turkish restart line', () => {
  assert.equal(logic.UPDATE_NOTIFICATION, 'Yeni sürüm hazır, yeniden başlat');
  const updater = fs.readFileSync(path.join(__dirname, '..', 'src', 'updater.js'), 'utf8');
  assert.match(updater, /updater\.log/);
  assert.match(updater, /runStartup/);
  assert.match(updater, /autoInstallOnAppQuit\s*=\s*true/);
  assert.match(updater, /UPDATE_NOTIFICATION/);
  assert.match(updater, /quitAndInstall\(true,\s*true\)/);
});

test('release workflow publishes latest.yml with the Actions token', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'desktop-release.yml'), 'utf8');
  assert.match(workflow, /windows-latest/);
  assert.match(workflow, /workflow_dispatch/);
  assert.match(workflow, /tags:[\s\S]*v\*/);
  assert.match(workflow, /GITHUB_TOKEN/);
  assert.match(workflow, /latest\.yml/);
  assert.match(workflow, /--publish always/);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.version, '1.4.1');
  assert.equal(pkg.build.publish.provider, 'github');
  assert.equal(pkg.build.publish.owner, 'burakkbatkal');
  assert.equal(pkg.build.publish.repo, 'metin-zamanlayici');
  assert.equal(pkg.build.electronUpdaterCompatibility, '>=6.0.0');
  assert.equal(pkg.build.win.target[0].target, 'nsis');
  assert.equal(pkg.build.win.target[1].target, 'portable');
  const ignore = fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8');
  assert.match(ignore, /node_modules/);
  assert.match(ignore, /dist/);
});

test('view modes stay addressable and the shell has no global shortcuts', () => {
  assert.equal(logic.modeFromDigit('0').id, 'normal');
  assert.equal(logic.modeFromDigit('1').label, 'Kompakt şerit');
  assert.equal(logic.modeFromDigit('2').label, 'Çerçevesiz mini');
  assert.equal(logic.modeFromDigit('3').label, 'Yarı saydam');
  assert.equal(logic.modeFromDigit('4').label, 'Mini sıra');
  assert.equal(logic.modeFromDigit('5'), null);
  assert.equal(logic.isFramelessMode('transparent'), true);
  assert.equal(logic.isFramelessMode('compact'), false);
  assert.equal(logic.isOverlayMode('compact'), true);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  assert.equal(main.includes('globalShortcut'), false);
  assert.equal(main.includes('CommandOrControl+Alt'), false);
  for (const label of ['Normal', 'Kompakt şerit', 'Çerçevesiz mini', 'Yarı saydam', 'Her zaman üstte', 'Yenile', 'Tıklama geçişi', 'Opaklık']) {
    assert.match(preload, new RegExp(label));
  }
  assert.match(main, /Tıklama geçişini kapat/);
});

test('launcher download status is Turkish with percent, MB and speed', () => {
  const status = logic.downloadStatus('1.4.0', {
    percent: 42.7,
    transferred: 52.3 * 1024 * 1024,
    total: 116.2 * 1024 * 1024,
    bytesPerSecond: 4.1 * 1024 * 1024
  });
  assert.equal(status.stage, 'downloading');
  assert.equal(status.text, 'Yeni sürüm indiriliyor (1.4.0)');
  assert.equal(status.detail, '%42  ·  52,3 / 116,2 MB  ·  4,1 MB/sn');
  assert.equal(Math.round(status.percent), 43);
});

test('launcher download status copes with missing numbers', () => {
  const status = logic.downloadStatus('1.4.0', { transferred: 1024 * 1024, total: 4 * 1024 * 1024 });
  assert.equal(status.percent, 25);
  assert.equal(status.detail, '%25  ·  1,0 / 4,0 MB');
  assert.equal(logic.downloadStatus('1.4.0', null).percent, 0);
  assert.equal(logic.formatSpeed(512 * 1024), '512 KB/sn');
  assert.equal(logic.formatSpeed(0), '');
});

test('launcher texts and timeouts match the patcher spec', () => {
  assert.equal(logic.LAUNCHER_TEXT.checking, 'Güncellemeler kontrol ediliyor…');
  assert.equal(logic.LAUNCHER_TEXT.uptodate, 'Güncel');
  assert.equal(logic.LAUNCHER_TEXT.installing, 'Kuruluyor…');
  assert.equal(logic.LAUNCHER_TEXT.failed, 'Güncelleme kontrol edilemedi');
  assert.equal(logic.LAUNCHER_CHECK_TIMEOUT_MS, 10000);
});

test('launcher files exist and the page has no keyboard handlers', () => {
  const dir = path.join(__dirname, '..', 'src');
  const html = fs.readFileSync(path.join(dir, 'launcher.html'), 'utf8');
  assert.ok(fs.existsSync(path.join(dir, 'launcher-preload.js')));
  assert.ok(html.includes('Metin Zamanlayıcı'));
  assert.ok(!/key(down|up|press)/i.test(html));
  assert.ok(!html.includes('<script src'));
});

test('strip time box is larger and high contrast, driven by variables', () => {
  for (const mode of ['compact', 'frameless']) {
    const css = cssFor(mode);
    assert.match(css, /--mz-time-size:\s*21px/);
    assert.match(css, /--mz-time-weight:\s*900/);
    assert.match(css, /input\[type="time"\][^}]*font-size:\s*var\(--mz-time-size\)/);
  }
});

test('strip keeps the site colours, glow and pulse (1.4.1)', () => {
  for (const mode of ['compact', 'frameless']) {
    const css = cssFor(mode);
    assert.match(css, /input\[type="time"\] \{[^}]*color:\s*var\(--cc\)/);
    assert.match(css, /input\[type="time"\] \{[^}]*border:\s*1px solid var\(--cc\)/);
    assert.match(css, /input\[type="time"\] \{[^}]*text-shadow:[^;]*var\(--cc\)/);
    // glow and the soon / urgent shadow are no longer switched off
    assert.doesNotMatch(css, /box-shadow:\s*none/);
    assert.doesNotMatch(css, /text-shadow:\s*none/);
    assert.doesNotMatch(css, /\.card:before \{ display:\s*none/);
    assert.match(css, /--mz-time-size:\s*21px/);
  }
});

test('strip shows the site buttons and extras instead of hiding them (1.4.1)', () => {
  const css = cssFor('compact');
  const hidden = css.slice(css.indexOf('html.mz-strip .orn'), css.indexOf('/* Top line'));
  const hiddenSelectors = hidden.split('\n').map(line => line.replace(/^html\.mz-strip /, '').replace(/[,{].*$/, '').trim());
  for (const selector of ['.row', '.undo', '#hepsiWrap', '.hepsi-wrap', '#next', '.bar', '.lgd', '.log', '.hdr', '.maint-btn']) {
    assert.ok(!hiddenSelectors.includes(selector), selector + ' must not be in the hidden list');
  }
  for (const selector of ['.hepsi-wrap.show', '.maint-btn', '#next', '#next .ord', '.lgd', '.card:has(.lgd[open]) .cal']) {
    assert.ok(css.includes(selector), selector);
  }
  assert.doesNotMatch(css, /#next \.ord[^\n]*display:\s*none/);
  assert.doesNotMatch(css, /mz-reveal|mz-normal/);
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  assert.equal(/mz-normal|ensureNormalButtons|mz-reveal/.test(preload), false);
  assert.match(preload, /data-mode="normal"/);
  // the page keeps its own database code: the shell never talks to Firebase
  for (const file of ['preload.js', 'main.js', 'chrome.js']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');
    assert.equal(/firebase/i.test(text.replace(/firebase\.json/gi, '')), false, file);
  }
});

test('fitting the strip changes only the height and keeps x and y', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const moved = { x: 400, y: 300, width: 900, height: 230 };
  const grown = logic.fitBounds(moved, 260, 30, area);
  assert.deepEqual(grown, { x: 400, y: 300, width: 900, height: 290 });
  const small = logic.fitBounds(moved, 120, 0, area);
  assert.equal(small.x, 400);
  assert.equal(small.y, 300);
  assert.equal(small.height, 120);
  assert.equal(logic.fitBounds(moved, 10, 0, area), null);
  assert.equal(logic.fitBounds(moved, NaN, 0, area), null);
});

test('fitting moves the strip up only when it would run off the bottom', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const low = { x: 50, y: 900, width: 900, height: 230 };
  const next = logic.fitBounds(low, 300, 0, area);
  assert.equal(next.x, 50);
  assert.equal(next.width, 900);
  assert.equal(next.height, 300);
  assert.equal(next.y, 740);
  const huge = logic.fitBounds(low, 5000, 0, { x: 0, y: 0, width: 1920, height: 200 });
  assert.equal(huge.height, 200);
  assert.equal(huge.y, 0);
  const second = { x: 1920, y: 100, width: 800, height: 150 };
  const other = { x: 1920, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(logic.fitBounds(second, 200, 0, other), { x: 1920, y: 100, width: 800, height: 200 });
});

test('a saved strip position survives mode switches and relaunches', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const saved = { x: 300, y: 500, width: 900, height: 200 };
  assert.deepEqual(logic.stripBounds(area, saved, [area], false), saved);
  // explicit "Şeridi sağ üste al" snaps, keeping width
  assert.deepEqual(logic.stripBounds(area, saved, [area], true), { x: 1020, y: 0, width: 900, height: 200 });
  // nothing saved, or saved off every display: default top-right
  assert.deepEqual(logic.stripBounds(area, null, [area], false), { x: 960, y: 0, width: 960, height: 230 });
  const gone = { x: 5000, y: 5000, width: 900, height: 200 };
  assert.deepEqual(logic.stripBounds(area, gone, [area], false), { x: 1020, y: 0, width: 900, height: 230 });
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /ensureFrame\(!!opts\.snap\)/);
  assert.doesNotMatch(main, /ensureFrame\(!!opts\.snap \|\| stripEnter\)/);
  assert.match(main, /setMode\(msg\.mode, \{\}\)/);
});

test('digit keys 0-3 switch views unless typing or modified', () => {
  const key = (k, extra) => Object.assign({ type: 'keyDown', key: k }, extra || {});
  assert.equal(logic.digitShortcut(key('0'), false).id, 'normal');
  assert.equal(logic.digitShortcut(key('1'), false).id, 'compact');
  assert.equal(logic.digitShortcut(key('2'), false).id, 'frameless');
  assert.equal(logic.digitShortcut(key('3'), false).id, 'transparent');
  assert.equal(logic.digitShortcut(key('4'), false).id, 'mini');
  assert.equal(logic.digitShortcut(key('5'), false), null);
  assert.equal(logic.digitShortcut(key('a'), false), null);
  assert.equal(logic.digitShortcut(key('1'), true), null);
  assert.equal(logic.digitShortcut(key('1', { control: true }), false), null);
  assert.equal(logic.digitShortcut(key('1', { alt: true }), false), null);
  assert.equal(logic.digitShortcut(key('1', { shift: true }), false), null);
  assert.equal(logic.digitShortcut(key('1', { isAutoRepeat: true }), false), null);
  assert.equal(logic.digitShortcut({ type: 'keyUp', key: '1' }, false), null);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /logic\.digitShortcut\(input, typing\)/);
  assert.equal(main.includes('globalShortcut'), false);
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  assert.match(preload, /focusin/);
  assert.match(preload, /'typing'/);
});

test('top bar fold state is remembered across launches', () => {
  const saved = JSON.parse(JSON.stringify(logic.normalizeState({ mode: 'compact', barCollapsed: true })));
  assert.equal(logic.normalizeState(saved).barCollapsed, true);
  assert.equal(logic.normalizeState(saved).mode, 'compact');
  assert.equal(logic.normalizeState({ mode: 'compact', barCollapsed: false }).barCollapsed, false);
  assert.equal(logic.defaultState().barCollapsed, false);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  const ready = main.slice(main.indexOf('app.whenReady()'));
  assert.doesNotMatch(ready, /barCollapsed\s*=\s*true/);
});

test('opacity applies to the strip too and is saved per view', () => {
  assert.equal(logic.opacityField('normal'), null);
  assert.equal(logic.opacityField('compact'), 'stripOpacity');
  assert.equal(logic.opacityField('frameless'), 'stripOpacity');
  assert.equal(logic.opacityField('transparent'), 'opacity');
  assert.equal(logic.defaultState().stripOpacity, 1);
  assert.equal(logic.modeOpacity({ mode: 'normal', opacity: 0.5, stripOpacity: 0.5 }), 1);
  assert.equal(logic.modeOpacity({ mode: 'compact', opacity: 0.5, stripOpacity: 0.6 }), 0.6);
  assert.equal(logic.modeOpacity({ mode: 'transparent', opacity: 0.5, stripOpacity: 0.6 }), 0.5);
  assert.equal(logic.modeOpacity({ mode: 'frameless', opacity: 0.5 }), 1);
  assert.equal(logic.normalizeState({ stripOpacity: 0.1 }).stripOpacity, 0.3);
  // old saved files without stripOpacity keep an opaque strip
  assert.equal(logic.normalizeState({ mode: 'compact', opacity: 0.75 }).stripOpacity, 1);
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  assert.match(preload, /opts\.mode !== 'normal'/);
});

test('the app forces Chromium to tr-TR so time boxes stay 24-hour', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /appendSwitch\(\s*['"]lang['"]\s*,\s*['"]tr-TR['"]\s*\)/);
  // Must be set on the process, before the ready event, not later in whenReady.
  const readyAt = main.indexOf('app.whenReady()');
  const langAt = main.indexOf("appendSwitch('lang'");
  assert.ok(langAt !== -1 && (readyAt === -1 || langAt < readyAt));
});

test('Mini sıra is a fifth view: key 4, frameless, always on top, own window kind', () => {
  assert.deepEqual(logic.MODES.map(mode => mode.id), ['normal', 'compact', 'frameless', 'transparent', 'mini']);
  assert.equal(logic.MODES[4].label, 'Mini sıra');
  assert.equal(logic.isFramelessMode('mini'), true);
  assert.equal(logic.isOverlayMode('mini'), true);
  assert.equal(logic.windowKind('mini'), 'mini');
  assert.equal(logic.windowKind('frameless'), 'frameless');
  assert.equal(logic.windowKind('transparent'), 'frameless');
  assert.equal(logic.windowKind('compact'), 'framed');
  assert.equal(logic.windowKind('normal'), 'framed');
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /transparent:\s*mini/);
  assert.match(main, /skipTaskbar:\s*mini/);
  assert.match(main, /setAlwaysOnTop\([^)]*'screen-saver'\)/);
  assert.match(main, /Mini sıra/);
  assert.match(main, /Tıklama geçirsin/);
  assert.equal(main.includes('globalShortcut'), false);
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  assert.match(preload, /data-mode="mini"/);
  // the shell only reads the page: no database code, no clicking of site buttons
  assert.equal(/firebase/i.test(preload), false);
  assert.equal(/\.click\(\)|dispatchEvent/.test(preload), false);
});

test('Mini sıra position is remembered separately and defaults to the lower-left', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const first = logic.miniBounds(area, null, [area], false);
  assert.deepEqual(first, { x: 16, y: 1040 - 120 - 16, width: 220, height: 120 });
  const saved = { x: 300, y: 500, width: 300, height: 110 };
  assert.deepEqual(logic.miniBounds(area, saved, [area], false), { x: 300, y: 500, width: 220, height: 110 });
  assert.deepEqual(logic.miniBounds(area, saved, [area], true), { x: 16, y: 1040 - 110 - 16, width: 220, height: 110 });
  const gone = { x: 9000, y: 9000, width: 220, height: 120 };
  assert.deepEqual(logic.miniBounds(area, gone, [area], false), first);
  assert.deepEqual(logic.defaultBounds('mini', area), first);
  const state = logic.normalizeState({
    mode: 'mini',
    bounds: { mini: { x: 30, y: 40, width: 220, height: 118 }, compact: { x: 1, y: 2, width: 900, height: 200 } }
  });
  assert.equal(state.mode, 'mini');
  assert.deepEqual(state.bounds.mini, { x: 30, y: 40, width: 220, height: 118 });
  assert.deepEqual(state.bounds.compact, { x: 1, y: 2, width: 900, height: 200 });
  assert.equal(logic.defaultState().bounds.mini, null);
  const roundtrip = logic.normalizeState(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(roundtrip.bounds.mini, state.bounds.mini);
});

test('dragging the mini handle moves the window and keeps it on the screen', () => {
  const start = { x: 100, y: 800, width: 220, height: 120 };
  assert.deepEqual(logic.dragBounds(start, { x: 10, y: 10 }, { x: 60, y: -20 }), { x: 150, y: 770, width: 220, height: 120 });
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(logic.clampIntoArea({ x: -50, y: 990, width: 220, height: 120 }, area), { x: 0, y: 920, width: 220, height: 120 });
  assert.deepEqual(logic.clampIntoArea({ x: 1800, y: -5, width: 220, height: 120 }, area), { x: 1700, y: 0, width: 220, height: 120 });
});

test('Mini sıra is click-through by default except over the drag handle', () => {
  assert.equal(logic.defaultState().miniClickThrough, true);
  assert.equal(logic.normalizeState({ miniClickThrough: false }).miniClickThrough, false);
  assert.equal(logic.normalizeState({}).miniClickThrough, true);
  const mini = { mode: 'mini', miniClickThrough: true, clickThrough: false };
  assert.equal(logic.wantsClickThrough(mini), true);
  assert.equal(logic.ignoreMouse(mini, false, false), true);
  assert.equal(logic.ignoreMouse(mini, true, false), false);
  assert.equal(logic.ignoreMouse(mini, false, true), false);
  assert.equal(logic.ignoreMouse({ mode: 'mini', miniClickThrough: false }, false, false), false);
  assert.equal(logic.ignoreMouse({ mode: 'transparent', clickThrough: true }, false, false), true);
  assert.equal(logic.ignoreMouse({ mode: 'transparent', clickThrough: false }, false, false), false);
  assert.equal(logic.ignoreMouse({ mode: 'compact', clickThrough: true, miniClickThrough: true }, false, false), false);
});

test('Mini sıra css hides the site, goes transparent, and colours rows per channel', () => {
  const css = cssFor('mini');
  assert.match(css, /html\.mz-mini main/);
  assert.match(css, /background:\s*transparent/);
  assert.match(css, /rgba\(12, 9, 7, 0\.5\)/);
  assert.match(css, /\.mz-mini-row\.soon/);
  assert.match(css, /\.mz-mini-row\.urgent/);
  assert.match(css, /color:\s*var\(--cc\)/);
  assert.doesNotMatch(cssFor('compact'), /mz-mini-row/);
  assert.doesNotMatch(cssFor('normal'), /mz-mini-row/);
});

test('Mini sıra rows are read from the site cards, sorted by next spawn', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  const block = preload.slice(preload.indexOf('// <mini-rows>'), preload.indexOf('// </mini-rows>'));
  assert.ok(block.includes('function miniRows'));
  const raw = require('vm').runInNewContext(block + '; miniRows');
  const miniRows = input => JSON.parse(JSON.stringify(raw(input)));
  const rows = miniRows([
    { id: 'c1', rem: '05:07', at: 'Sonraki 12:10:50', cls: 'card' },
    { id: 'c2', rem: '01:25', at: 'Sonraki 12:07:08', cls: 'card' },
    { id: 'c3', rem: '00:13', at: 'Sonraki 12:05:56', cls: 'card soon urgent' },
    { id: 'c4', rem: '--:--', at: 'Saat girilmedi', cls: 'card' }
  ]);
  assert.deepEqual(rows.map(row => row.c), [3, 2, 1, 4]);
  assert.equal(rows[0].state, 'urgent');
  assert.equal(rows[0].at, '12:05:56');
  assert.equal(rows[2].rem, '05:07');
  assert.equal(rows[3].rem, '--:--');
  assert.equal(rows[3].at, '');
  assert.equal(rows[3].state, '');
  const soon = miniRows([{ id: 'c2', rem: '02:00', at: 'Sonraki 1:00:00', cls: 'card soon' }, { id: 'c1', rem: '02:00', at: '', cls: 'card' }]);
  assert.deepEqual(soon.map(row => row.c), [1, 2]);
  assert.equal(soon[1].state, 'soon');
  assert.deepEqual(miniRows(null), []);
});
