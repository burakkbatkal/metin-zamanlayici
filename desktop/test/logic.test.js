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
  assert.equal(pkg.version, '1.5.3');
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
  assert.equal(logic.modeFromDigit('4'), null);
  assert.equal(logic.isFramelessMode('transparent'), true);
  assert.equal(logic.isFramelessMode('compact'), false);
  assert.equal(logic.isOverlayMode('compact'), true);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  assert.equal(main.replace(/\/\/ ---- Çıktı kısayolları[\s\S]*?function panelToggleLabel/, '').replace(/globalShortcut\.unregisterAll\(\)/, '').replace(/, globalShortcut,/, ',').includes('globalShortcut'), false); // 1.5.1: only the 6-9 block uses it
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
  assert.equal(status.text, '1.4.0 indiriliyor (116,2 MB)');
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
  assert.equal(logic.digitShortcut(key('4'), false), null);
  assert.equal(logic.digitShortcut(key('5'), false), null);
  assert.equal(logic.digitShortcut(key('a'), false), null);
  assert.equal(logic.digitShortcut(key('1'), true), null);
  assert.equal(logic.digitShortcut(key('1', { control: true }), false), null);
  assert.equal(logic.digitShortcut(key('1', { alt: true }), false), null);
  assert.equal(logic.digitShortcut(key('1', { shift: true }), false), null);
  assert.equal(logic.digitShortcut(key('1', { isAutoRepeat: true }), false), null);
  assert.equal(logic.digitShortcut({ type: 'keyUp', key: '1' }, false), null);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /logic\.digitAction\(input, typing\)/);
  assert.equal(main.replace(/\/\/ ---- Çıktı kısayolları[\s\S]*?function panelToggleLabel/, '').replace(/globalShortcut\.unregisterAll\(\)/, '').replace(/, globalShortcut,/, ',').includes('globalShortcut'), false); // 1.5.1: only the 6-9 block uses it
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

test('Sıra paneli is a separate window: no fifth view, key 4 toggles it', () => {
  assert.deepEqual(logic.MODES.map(mode => mode.id), ['normal', 'compact', 'frameless', 'transparent']);
  assert.equal(logic.isFramelessMode('mini'), false);
  assert.equal(logic.isOverlayMode('mini'), false);
  assert.equal(logic.windowKind('frameless'), 'frameless');
  assert.equal(logic.windowKind('compact'), 'framed');
  const key = (k, extra) => Object.assign({ type: 'keyDown', key: k }, extra || {});
  assert.deepEqual(logic.digitAction(key('4'), false), { kind: 'panel' });
  assert.equal(logic.digitAction(key('2'), false).mode.id, 'frameless');
  assert.equal(logic.digitAction(key('4'), true), null);
  assert.equal(logic.digitAction(key('4', { control: true }), false), null);
  assert.equal(logic.digitAction(key('4', { isAutoRepeat: true }), false), null);
  assert.equal(logic.digitAction(key('5'), false), null);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  // the panel is its own BrowserWindow with its own page; the main window is never made see-through
  assert.match(main, /panel-preload\.js/);
  assert.match(main, /panel\.html/);
  assert.match(main, /transparent:\s*true/);
  assert.match(main, /skipTaskbar:\s*true/);
  assert.match(main, /setAlwaysOnTop\(true, 'screen-saver'\)/);
  assert.equal(/state\.mode === 'mini'|'mini'/.test(main), false);
  assert.equal(main.includes('focusable'), false);
  assert.equal(main.replace(/\/\/ ---- Çıktı kısayolları[\s\S]*?function panelToggleLabel/, '').replace(/globalShortcut\.unregisterAll\(\)/, '').replace(/, globalShortcut,/, ',').includes('globalShortcut'), false); // 1.5.1: only the 6-9 block uses it
  assert.match(main, /Normal görünüm/);
  assert.match(main, /Sıra panelini kapat/);
  assert.match(main, /Sıra panelini aç/);
});

test('panel on/off is a saved toggle and survives restarts', () => {
  const off = logic.defaultState();
  assert.equal(off.panelOpen, false);
  const on = logic.togglePanel(off);
  assert.equal(on.panelOpen, true);
  assert.equal(logic.togglePanel(on).panelOpen, false);
  assert.equal(off.panelOpen, false);
  const reloaded = logic.normalizeState(JSON.parse(JSON.stringify(on)));
  assert.equal(reloaded.panelOpen, true);
  assert.equal(logic.normalizeState({ panelOpen: 'yes' }).panelOpen, true);
  assert.equal(logic.normalizeState({}).panelOpen, false);
  // a user close (×) goes through setPanelOpen(false); a quit never clears panelOpen
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /type === 'close'\) setPanelOpen\(false\)/);
  assert.match(main, /if \(state\.panelOpen\) createPanelWindow\(\)/);
  const before = main.slice(main.indexOf("app.on('before-quit'"), main.indexOf("app.on('will-quit'"));
  assert.doesNotMatch(before, /panelOpen\s*=/);
  // closing the main window closes the panel too
  assert.match(main, /win === mainWindow && !recreating\) closePanelWindow\(\)/);
});

test('a saved Mini sıra view from 1.4.1 recovers to Normal, with the panel keeping its spot', () => {
  const stuck = logic.normalizeState({
    mode: 'mini',
    alwaysOnTop: true,
    clickThrough: true,
    barCollapsed: true,
    miniClickThrough: false,
    bounds: { mini: { x: 30, y: 600, width: 220, height: 118 }, compact: { x: 1, y: 2, width: 900, height: 200 } }
  });
  assert.equal(stuck.mode, 'normal');
  assert.equal(stuck.alwaysOnTop, false);
  assert.equal(stuck.clickThrough, false);
  assert.equal(stuck.barCollapsed, false);
  assert.equal(stuck.panelOpen, false);
  assert.equal(stuck.panelClickThrough, false);
  assert.deepEqual(stuck.bounds.panel, { x: 30, y: 600, width: 220, height: 118 });
  assert.deepEqual(stuck.bounds.compact, { x: 1, y: 2, width: 900, height: 200 });
  assert.equal('mini' in stuck.bounds, false);
  assert.equal(logic.normalizeState({ mode: 'compact', alwaysOnTop: true }).alwaysOnTop, true);
  assert.equal(logic.normalizeState({ mode: 'compact' }).mode, 'compact');
  assert.equal(logic.normalizeState({ mode: 'whatever' }).mode, 'normal');
});

test('panel position is remembered separately and defaults to the lower-left', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const first = logic.panelBounds(area, null, [area], false);
  assert.deepEqual(first, { x: 16, y: 1040 - 140 - 16, width: 236, height: 140 });
  const saved = { x: 300, y: 500, width: 300, height: 110 };
  assert.deepEqual(logic.panelBounds(area, saved, [area], false), { x: 300, y: 500, width: 236, height: 110 });
  assert.deepEqual(logic.panelBounds(area, saved, [area], true), { x: 16, y: 1040 - 110 - 16, width: 236, height: 110 });
  assert.deepEqual(logic.panelBounds(area, { x: 9000, y: 9000, width: 236, height: 120 }, [area], false).x, 16);
  const state = logic.normalizeState({ bounds: { panel: { x: 30, y: 40, width: 236, height: 130 } } });
  assert.deepEqual(state.bounds.panel, { x: 30, y: 40, width: 236, height: 130 });
  assert.equal(logic.defaultState().bounds.panel, null);
  assert.deepEqual(logic.normalizeState(JSON.parse(JSON.stringify(state))).bounds.panel, state.bounds.panel);
});

test('dragging the panel handle moves the window and keeps it on the screen', () => {
  const start = { x: 100, y: 800, width: 236, height: 130 };
  assert.deepEqual(logic.dragBounds(start, { x: 10, y: 10 }, { x: 60, y: -20 }), { x: 150, y: 770, width: 236, height: 130 });
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(logic.clampIntoArea({ x: -50, y: 990, width: 236, height: 130 }, area), { x: 0, y: 910, width: 236, height: 130 });
  assert.deepEqual(logic.clampIntoArea({ x: 1800, y: -5, width: 236, height: 130 }, area), { x: 1684, y: 0, width: 236, height: 130 });
});

test('panel is click-through except on its handle, and the main window never is (outside Yarı saydam)', () => {
  assert.equal(logic.defaultState().panelClickThrough, true);
  assert.equal(logic.panelIgnoreMouse({ panelClickThrough: true }, false, false), true);
  assert.equal(logic.panelIgnoreMouse({ panelClickThrough: true }, true, false), false);
  assert.equal(logic.panelIgnoreMouse({ panelClickThrough: true }, false, true), false);
  assert.equal(logic.panelIgnoreMouse({ panelClickThrough: false }, false, false), false);
  assert.equal(logic.wantsClickThrough({ mode: 'transparent', clickThrough: true }), true);
  assert.equal(logic.wantsClickThrough({ mode: 'compact', clickThrough: true }), false);
  assert.equal(logic.wantsClickThrough({ mode: 'normal', clickThrough: true }), false);
});

test('rows sent over IPC have a fixed, cleaned shape', () => {
  const rows = logic.sanitizeRows([
    { c: 3, secs: 13, rem: '00:13', at: '12:05:56', state: 'urgent' },
    { c: 2, secs: 85, rem: '01:25', at: '12:07:08', state: 'soon', extra: '<img onerror=x>' },
    { c: 1, secs: 307, rem: '<b>05:07</b>', at: '12:10:50', state: 'weird' },
    { c: 4, secs: null, rem: '--:--', at: '', state: '' },
    { c: 4, secs: 5, rem: '00:05', at: '', state: '' },
    { c: 9, secs: 1, rem: '00:01', at: '', state: '' },
    null
  ]);
  assert.deepEqual(rows, [
    { c: 3, secs: 13, rem: '00:13', at: '12:05:56', state: 'urgent' },
    { c: 2, secs: 85, rem: '01:25', at: '12:07:08', state: 'soon' },
    { c: 1, secs: null, rem: '--:--', at: '', state: '' },
    { c: 4, secs: null, rem: '--:--', at: '', state: '' }
  ]);
  for (const row of rows) assert.deepEqual(Object.keys(row), ['c', 'secs', 'rem', 'at', 'state']);
  assert.deepEqual(logic.sanitizeRows('nope'), []);
  assert.deepEqual(logic.sanitizeRows(undefined), []);
  assert.equal(logic.sanitizeRows(new Array(10).fill({ c: 1, secs: 1, rem: '00:01', at: '', state: '' })).length, 1);
});

test('rows are read from the site cards in the main window and sorted by next spawn', () => {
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
  assert.equal(rows[3].rem, '--:--');
  assert.equal(rows[3].secs, null);
  // what the page produces passes the main-process check unchanged
  assert.deepEqual(logic.sanitizeRows(rows), rows);
  assert.deepEqual(miniRows(null), []);
  // read-only: the shell never clicks the site's buttons and has no database code
  assert.equal(/firebase/i.test(preload), false);
  assert.equal(/\.click\(\)/.test(preload), false);
  // the only event the preload fires is the plain 'mz-ingame' notice for the site
  const fired = preload.match(/dispatchEvent\([^)]*\)\)?/g) || [];
  assert.deepEqual(fired, ["dispatchEvent(new Event('mz-ingame'))"]);
  assert.match(preload, /ipcRenderer\.send\('mz-rows'/);
  assert.match(preload, /data-act="panel"/);
  assert.match(preload, />Sıra paneli</);
});

test('the panel page is self-contained: title, column heads, SIRADAKİ badge, × button, no site', () => {
  const dir = path.join(__dirname, '..', 'src');
  const html = fs.readFileSync(path.join(dir, 'panel.html'), 'utf8');
  for (const text of ['METİN SIRASI', 'kanal', 'kalan', 'çıkış saati', 'SIRADAKİ', 'id="x"', 'Paneli kapat']) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(!/firebase|https?:\/\//i.test(html));
  assert.match(html, /script-src 'unsafe-inline'/);
  const preload = fs.readFileSync(path.join(dir, 'panel-preload.js'), 'utf8');
  assert.match(preload, /exposeInMainWorld\('mzPanel'/);
  assert.ok(!/firebase/i.test(preload));
});

test('launcher page may run its inline script (CSP allows it)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'launcher.html'), 'utf8');
  assert.match(html, /script-src 'unsafe-inline'/);
});

test('tray icon files ship next to the app, not inside the asar', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const extra = pkg.build.extraResources;
  assert.ok(Array.isArray(extra) && extra.length === 1);
  assert.equal(extra[0].from, 'assets');
  assert.equal(extra[0].to, 'assets');
  for (const name of ['tray-16.png', 'tray-32.png', 'tray-48.png', 'icon.ico', 'icon.png']) {
    assert.ok(extra[0].filter.includes(name), name + ' in extraResources');
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', name)), name + ' exists');
  }
  const png = file => fs.readFileSync(path.join(__dirname, '..', 'assets', file));
  for (const [file, size] of [['tray-16.png', 16], ['tray-32.png', 32], ['tray-48.png', 48]]) {
    const data = png(file);
    assert.equal(data.readUInt32BE(16), size);
    assert.equal(data.readUInt32BE(20), size);
  }
  assert.equal(
    logic.assetFile('C:\\App\\resources', true, '/src', 'tray-16.png').replace(/\\/g, '/'),
    'C:/App/resources/assets/tray-16.png'.replace(/\\/g, '/')
  );
  assert.equal(
    logic.assetFile('/x/resources', false, path.join('/repo', 'desktop', 'src'), 'icon.png'),
    path.join('/repo', 'desktop', 'assets', 'icon.png')
  );
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /logic\.assetFile\(process\.resourcesPath, app\.isPackaged/);
  assert.match(main, /tray-16\.png/);
  assert.match(main, /applyTrayTooltip\(\)/);
  assert.equal(logic.APP_TITLE, 'Metin Zamanlayıcı');
  assert.doesNotMatch(main, /page-title-updated/);
  assert.match(main, /tray\.on\('click', \(\) => reveal\(true\)\)/);
});

test('release workflow creates the release first so parallel publishers do not race', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'desktop-release.yml'), 'utf8');
  const make = workflow.indexOf('Make sure the release exists');
  const build = workflow.indexOf('Build and publish Windows installers');
  assert.ok(make > 0 && build > make, 'release step comes before the build');
  assert.match(workflow, /gh release create \$tag/);
  assert.match(workflow, /--target "\$\{\{ github\.sha \}\}"/);
  assert.match(workflow, /gh release list/);
  assert.match(workflow, /github\.ref_type/);
  assert.match(workflow, /tags:[\s\S]*v\*/);
  assert.match(workflow, /startsWith\(github\.ref, 'refs\/tags\/v'\)/);
});


// ---- 1.5.0 ----

test('1.5.0 panel badges: SIRADAKİ first timed row, SON ÇIKAN last timed row', () => {
  const rows = [{ secs: 10 }, { secs: 100 }, { secs: 200 }, { secs: null }];
  assert.deepEqual(logic.panelBadges(rows), { next: 0, last: 2 });
  assert.deepEqual(logic.panelBadges([{ secs: 5 }]), { next: 0, last: -1 });
  assert.deepEqual(logic.panelBadges([]), { next: -1, last: -1 });
  assert.deepEqual(logic.panelBadges(null), { next: -1, last: -1 });
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel.html'), 'utf8');
  assert.match(html, /SON ÇIKAN/);
  assert.match(html, /SIRADAKİ/);
});

test('1.5.0 panel opacity snaps to 30/50/70/85/100 and is remembered', () => {
  assert.deepEqual(logic.PANEL_OPACITIES, [0.3, 0.5, 0.7, 0.85, 1]);
  assert.equal(logic.normalizePanelOpacity(undefined), logic.PANEL_OPACITY_DEFAULT);
  assert.equal(logic.normalizePanelOpacity('x'), logic.PANEL_OPACITY_DEFAULT);
  assert.equal(logic.normalizePanelOpacity(0.84), 0.85);
  assert.equal(logic.normalizePanelOpacity(0.1), 0.3);
  assert.equal(logic.normalizePanelOpacity(5), 1);
  assert.equal(logic.normalizeState({ panelOpacity: 0.7 }).panelOpacity, 0.7);
  assert.equal(logic.normalizeState({}).panelOpacity, logic.PANEL_OPACITY_DEFAULT);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /setPanelOpacity/);
});

test('1.5.0 player name is cleaned and remembered', () => {
  assert.equal(logic.sanitizeName('  Burak   Ç. <script>  '), 'Burak Ç. script');
  assert.equal(logic.sanitizeName('a'.repeat(40)).length, 20);
  assert.equal(logic.sanitizeName(null), '');
  assert.equal(logic.normalizeState({ playerName: 'Kılıç<>' }).playerName, 'Kılıç');
});

test('1.5.0 game is found only by window title (HardMt2) in tasklist output', () => {
  assert.equal(logic.isGameTitle('HardMt2 - Burak'), true);
  assert.equal(logic.isGameTitle('hardmt2'), true);
  assert.equal(logic.isGameTitle('Metin2'), false);
  const out = [
    '"explorer.exe","1234","Console","1","80.000 K","Running","PC\\burak","0:00:10","Program Manager"',
    '"HardMt2.bin","4321","Console","1","400.000 K","Running","PC\\burak","0:05:00","HardMt2"',
    ''
  ].join('\r\n');
  assert.equal(logic.tasklistHasGame(out), true);
  assert.equal(logic.tasklistHasGame(out.replace(/"HardMt2"/, '"N/A"')), false);
  assert.equal(logic.tasklistHasGame(''), false);
  assert.equal(logic.GAME_POLL_MS, 15000);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /tasklist\.exe/);
  assert.match(main, /setInterval\(pollGame, logic\.GAME_POLL_MS\)/);
  // no game memory, packets, injection or key hooks (1.5.1: only plain globalShortcut for 6-9, see below)
  assert.equal(/ReadProcessMemory|pcap|robotjs|ffi-napi|iohook|uiohook/.test(main), false);
  assert.equal((main.match(/globalShortcut\.register\(/g) || []).length, 1);
});

test('1.5.0 app tells the site about the game through a read-only bridge', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  assert.match(preload, /exposeInMainWorld\('mzApp'/);
  assert.match(preload, /inGame: \(\) => appGame\.inGame/);
  assert.equal(/firebase|\.ref\(/i.test(preload), false);
});

test('1.5.0 launcher download is shown for at least 2.5 s', () => {
  assert.equal(logic.LAUNCHER_MIN_DOWNLOAD_MS, 2500);
  assert.equal(logic.shownPercent(100, 0), 0);
  assert.equal(logic.shownPercent(100, 1250), 50);
  assert.equal(logic.shownPercent(100, 2500), 100);
  assert.equal(logic.shownPercent(40, 2500), 40);
  assert.equal(logic.shownPercent(80, 99999, 0), 80);
});

test('1.5.0 Yenilikler come from release notes, else the local changelog', () => {
  assert.deepEqual(logic.notesForVersion('1.5.0', '<ul><li>Bir</li><li>İki</li></ul>').slice(0, 2), ['• Bir', '• İki']);
  const local = logic.notesForVersion('1.5.0', null);
  assert.ok(local.length >= 2);
  assert.ok(local.every(line => line.startsWith('• ')));
  assert.deepEqual(logic.notesForVersion('0.0.1', ''), []);
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'launcher.html'), 'utf8');
  assert.match(html, /Yenilikler/);
});

test('1.5.0 ask window replaces window.prompt', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.equal(/prompt\(/.test(main), false);
  assert.match(main, /askText\(/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'ask.html'), 'utf8');
  assert.match(html, /script-src 'unsafe-inline'/);
  assert.match(html, /Vazgeç/);
});

test('1.5.0 strip keeps the site EXP box visible and compact', () => {
  const { STRIP_CSS } = require('../src/chrome');
  assert.match(STRIP_CSS, /html\.mz-strip \.exp-box \{/);
  assert.equal(/\.exp-box[^{]*\{[^}]*display:\s*none/.test(STRIP_CSS), false);
});

// ---- 1.5.1 ----
test('1.5.1 keys 6/7/8/9 mean CH1..CH4, nothing else does', () => {
  assert.deepEqual(logic.ciktiKeys(), ['6', '7', '8', '9']);
  assert.equal(logic.ciktiChannel('6'), 1);
  assert.equal(logic.ciktiChannel('7'), 2);
  assert.equal(logic.ciktiChannel('8'), 3);
  assert.equal(logic.ciktiChannel('9'), 4);
  for (const k of ['0', '1', '5', 'a', '', null, undefined, 'constructor', '__proto__']) assert.equal(logic.ciktiChannel(k), 0);
});

test('1.5.1 second press of the same channel inside 3 s is ignored', () => {
  const gate = logic.createCiktiGate(3000);
  assert.equal(gate.press(1, 1000), true);
  assert.equal(gate.press(1, 2500), false);
  assert.equal(gate.press(1, 3999), false);
  assert.equal(gate.press(2, 2000), true); // other channels are independent
  assert.equal(gate.press(1, 4000), true);
  assert.equal(gate.press(1, 5000), false);
  gate.release(1); // a failed mark must not block the retry
  assert.equal(gate.press(1, 5100), true);
  assert.equal(gate.press(0, 9e9), false);
  assert.equal(gate.press(5, 9e9), false);
  assert.equal(logic.CIKTI_DEBOUNCE_MS, 3000);
});

test('1.5.1 the page script clicks the channel\'s Şimdi çıktı button, only for 1-4', () => {
  for (const c of [1, 2, 3, 4]) assert.match(logic.ciktiScript(c), new RegExp('button\\[data-now="' + c + '"\\]'));
  assert.equal(logic.ciktiScript(0), 'false');
  assert.equal(logic.ciktiScript('1"]);alert(1);//'), 'false');
  // The script really runs the way the site does: a delegated click on the data-now button.
  let clicked = 0;
  const fake = { querySelector: sel => (sel === 'button[data-now="3"]' ? { click: () => { clicked++; } } : null) };
  assert.equal(new Function('document', 'return ' + logic.ciktiScript(3))(fake), true);
  assert.equal(clicked, 1);
  assert.equal(new Function('document', 'return ' + logic.ciktiScript(2))(fake), false);
  const site = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  assert.match(site, /<button data-now="\$\{c\}">Şimdi çıktı<\/button>/);
});

test('1.5.1 warning text names the keys that could not be registered', () => {
  assert.equal(logic.ciktiWarning([]), '');
  assert.match(logic.ciktiWarning(['8', '6']), /6, 8/);
  assert.equal(logic.ciktiWarning(['x']), '');
});

test('1.5.1 shortcuts bind only while the panel is open and HardMt2 is in front; warning only then', () => {
  assert.ok(logic.CIKTI_FOREGROUND_MS >= 300 && logic.CIKTI_FOREGROUND_MS <= 500);
  assert.equal(logic.parseForegroundLine('THardMt2'), 'HardMt2');
  assert.equal(logic.parseForegroundLine('\uFEFFTChrome\r'), 'Chrome');
  assert.equal(logic.parseForegroundLine('T'), '');
  assert.equal(logic.parseForegroundLine(''), '');
  assert.equal(logic.ciktiShouldBind('HardMt2', true), true);
  assert.equal(logic.ciktiShouldBind('HardMt2 - Tibax', true), true);
  assert.equal(logic.ciktiShouldBind('HardMt2', false), false);
  assert.equal(logic.ciktiShouldBind('HardMt2 - Tibax', false), false);
  assert.equal(logic.ciktiShouldBind('Google Chrome', true), false);
  assert.equal(logic.ciktiShouldBind('', true), false);
  assert.equal(logic.ciktiActive(true, true), true);
  assert.equal(logic.ciktiActive(true, false), false);
  assert.equal(logic.ciktiActive(false, true), false);
  assert.equal(logic.ciktiWarningIf(false, true, ['6', '7']), '');
  assert.equal(logic.ciktiWarningIf(true, false, ['6', '7']), '');
  assert.equal(logic.ciktiWarningIf(true, true, []), '');
  assert.match(logic.ciktiWarningIf(true, true, ['7']), /7/);
  const ps = logic.FOREGROUND_WATCH_PS;
  assert.match(ps, /GetForegroundWindow/);
  assert.match(ps, /GetWindowText/);
  assert.match(ps, new RegExp('Start-Sleep -Milliseconds ' + logic.CIKTI_FOREGROUND_MS));
  assert.doesNotMatch(ps, /OpenProcess|ReadProcessMemory|GetWindowThreadProcessId|tasklist|MainWindowTitle|GetKeyState|koffi/i);
  // Fake title + panel state the way main.js does.
  let bound = false;
  let warn = '';
  let panelOpen = true;
  const failed = ['6'];
  const apply = (title, panel) => {
    if (panel !== undefined) panelOpen = panel;
    const game = logic.isGameTitle(logic.parseForegroundLine(title));
    bound = logic.ciktiShouldBind(logic.parseForegroundLine(title), panelOpen);
    warn = logic.ciktiWarningIf(game, panelOpen, failed);
  };
  apply('TChrome');
  assert.equal(bound, false);
  assert.equal(warn, '');
  apply('THardMt2');
  assert.equal(bound, true);
  assert.match(warn, /6/);
  apply('THardMt2', false); // panel closed: keys and warning drop immediately
  assert.equal(bound, false);
  assert.equal(warn, '');
  apply('THardMt2', true); // panel reopened while game still in front
  assert.equal(bound, true);
  assert.match(warn, /6/);
  apply('TNotepad');
  assert.equal(bound, false);
  assert.equal(warn, '');
});

test('1.5.1 main registers 6-9 only while the panel is open and the game is in front', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /globalShortcut\.register\(key/);
  assert.match(main, /globalShortcut\.unregister\(key\)/);
  assert.match(main, /globalShortcut\.unregisterAll\(\)/);
  assert.match(main, /function startForegroundWatch\(\)/);
  assert.match(main, /function startCikti\(\) \{\s*startForegroundWatch\(\);/);
  assert.match(main, /function syncCikti\(\)/);
  assert.match(main, /setPanelOpen[\s\S]*?syncCikti\(\)/);
  assert.match(main, /if \(!logic\.ciktiActive\(gameForeground, state\.panelOpen\)\) return;/);
  assert.match(main, /if \(logic\.ciktiActive\(gameForeground, state\.panelOpen\) && ciktiFailed\.length\) registerCikti\(\)/);
  assert.match(main, /if \(failed\.length && logic\.ciktiActive\(gameForeground, state\.panelOpen\) && !ciktiWarned\)/);
  assert.match(main, /ciktiWarningIf\(gameForeground, state\.panelOpen, ciktiFailed\)/);
  assert.match(main, /Panel açıkken 6 7 8 9 = CH1–CH4/);
  assert.match(main, /powershell\.exe/);
  assert.match(main, /FOREGROUND_WATCH_PS/);
  assert.doesNotMatch(main, /scroll ?lock|GetKeyState|koffi|OpenProcess|ReadProcessMemory/i);
  const panel = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel.html'), 'utf8');
  assert.match(panel, /onFlash/);
  assert.match(panel, /id="warn"/);
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel-preload.js'), 'utf8');
  assert.match(preload, /mz-panel-flash/);
});

test('1.5.1 deneme odası is test, turns off to genel, and is remembered', () => {
  assert.equal(logic.TEST_ROOM, 'test');
  assert.equal(logic.MAIN_ROOM, 'genel');
  assert.equal(logic.TEST_ROOM_LABEL, 'TEST ODASI');
  assert.equal(logic.isTestRoom('test'), true);
  assert.equal(logic.isTestRoom('TEST'), false); // room codes are case-sensitive, like the site
  assert.equal(logic.isTestRoom('genel'), false);
  assert.equal(logic.isTestRoom(''), false);
  assert.equal(logic.roomForToggle(true), 'test');
  assert.equal(logic.roomForToggle(false), 'genel');
  assert.equal(logic.buildSiteUrl(logic.SITE_URL, logic.roomForToggle(true)), 'https://burakkbatkal.github.io/metin-zamanlayici/?oda=test');
  assert.equal(logic.buildSiteUrl(logic.SITE_URL, logic.roomForToggle(false)), 'https://burakkbatkal.github.io/metin-zamanlayici/?oda=genel');
  assert.equal(logic.normalizeState({ room: 'test' }).room, 'test');
  assert.equal(logic.normalizeState({ room: 'genel' }).room, 'genel');
  assert.equal(logic.trayTooltip('test', ''), 'Metin Zamanlayıcı – TEST ODASI');
  assert.match(logic.trayTooltip('test', 'Çıktı kısayolu çalışmıyor: 7 (başka uygulama tutuyor)'), /TEST ODASI/);
  assert.equal(logic.trayTooltip('genel', ''), 'Metin Zamanlayıcı');
  assert.doesNotMatch(logic.trayTooltip('genel', 'x'), /TEST ODASI/);
  // Switching rooms only changes the ?oda= URL; nothing here writes an interval or touches genel data.
  const logicSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'logic.js'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /Deneme odası \(test\)/);
  assert.equal((main.match(/testRoomMenuItem\(\)/g) || []).length, 3);
  assert.match(main, /function setTestRoom\(/);
  assert.match(main, /setRoom\(logic\.roomForToggle\(on\)\)/);
  assert.match(main, /testRoom: logic\.isTestRoom\(state\.room\)/);
  assert.doesNotMatch(main, /rooms\/genel/);
  assert.doesNotMatch(logicSrc + main, /interval.*=.*7\.75|7\.75.*interval/);
});

test('1.5.1 panel shows TEST ODASI only when the style says so', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel.html'), 'utf8');
  assert.match(html, /id="testTag"/);
  assert.match(html, /TEST ODASI/);
  assert.match(html, /classList\.toggle\('test-room', !!\(style && style\.testRoom\)\)/);
});

test('1.5.1 release notes exist and the launcher has the same lines', () => {
  const notes = fs.readFileSync(path.join(__dirname, '..', 'release-notes', '1.5.1.md'), 'utf8');
  assert.match(notes, /6, 7, 8, 9/);
  assert.match(notes, /panel/i);
  assert.match(notes, /HardMt2 öndeyken/);
  assert.match(notes, /Deneme odası \(test\)/);
  assert.match(notes, /TEST ODASI/);
  const local = logic.notesForVersion('1.5.1', null);
  assert.ok(local.length >= 2);
  assert.ok(local.some(line => /panel/i.test(line) && /HardMt2 öndeyken/.test(line)));
  assert.ok(local.some(line => /Deneme odası/.test(line)));
});

// ---- 1.5.2 ----
test('1.5.2 packaged app requests administrator; install stays per-user and settings stay in userData', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.build.win.requestedExecutionLevel, 'requireAdministrator');
  // Existing 1.5.1 installs are per-user; do not switch to Program Files.
  assert.equal(pkg.build.nsis.perMachine, false);
  assert.equal(pkg.build.nsis.oneClick, false);
  assert.equal(pkg.build.nsis.allowElevation, true);
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  const updater = fs.readFileSync(path.join(__dirname, '..', 'src', 'updater.js'), 'utf8');
  assert.match(main, /app\.getPath\('userData'\)/);
  assert.match(updater, /app\.getPath\('userData'\)/);
  assert.match(updater, /autoInstallOnAppQuit\s*=\s*true/);
  // No Windows startup entry (Run key would not start an admin app without UAC).
  assert.doesNotMatch(main, /setLoginItemSettings|openAtLogin|schtasks/i);
  assert.doesNotMatch(updater, /setLoginItemSettings|openAtLogin|schtasks/i);
});

test('1.5.2 release notes exist and the launcher has the same lines', () => {
  const notes = fs.readFileSync(path.join(__dirname, '..', 'release-notes', '1.5.2.md'), 'utf8');
  assert.match(notes, /yönetici olarak açılır/);
  assert.match(notes, /Windows onay sorar/);
  const local = logic.notesForVersion('1.5.2', null);
  assert.ok(local.length >= 1);
  assert.ok(local.some(line => /yönetici olarak açılır/.test(line)));
});

// ---- 1.5.3 ----
test('1.5.3 auto-update installs silently and relaunches; first-time wizard stays', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.version, '1.5.3');
  // Website first install still shows the directory / options wizard.
  assert.equal(pkg.build.nsis.oneClick, false);
  assert.equal(pkg.build.nsis.perMachine, false);
  const updater = fs.readFileSync(path.join(__dirname, '..', 'src', 'updater.js'), 'utf8');
  assert.match(updater, /quitAndInstall\(true,\s*true\)/);
  assert.doesNotMatch(updater, /quitAndInstall\(false/);
  assert.match(updater, /installDirectory/);
  assert.match(updater, /app\.getPath\('exe'\)/);
  const notes = fs.readFileSync(path.join(__dirname, '..', 'release-notes', '1.5.3.md'), 'utf8');
  assert.match(notes, /sessiz/);
  const local = logic.notesForVersion('1.5.3', null);
  assert.ok(local.some(line => /sessiz/.test(line)));
});
