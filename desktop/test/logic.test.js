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

test('compact strip snaps to the top-right at half width and about 110px', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const box = logic.compactBounds(area, null);
  assert.deepEqual(box, { x: 960, y: 0, width: 960, height: 110 });
  const resized = logic.compactBounds(area, { width: 800, height: 120 });
  assert.deepEqual(resized, { x: 1120, y: 0, width: 800, height: 120 });
  const oldTall = logic.compactBounds(area, { width: 800, height: 220 });
  assert.equal(oldTall.width, 800);
  assert.equal(oldTall.height, 110);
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
  assert.match(css, /\.row \{ display:\s*none/);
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
  assert.equal(pkg.version, '1.4.0');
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
