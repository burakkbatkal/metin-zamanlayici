#!/usr/bin/env node
'use strict';
/*
 * HardMt2 Efes herkese açık oyuncu sıralamasını okur (AI yok, giriş yok).
 * Doğrudan m2webacp çağrısı yok: public sayfa Chromium ile açılır,
 * sayfanın kendi ranking cevabı (veya tablo) okunur.
 *   https://hardmt2.com/efes/tr/ranking/players/
 * Çıktı: exp.csv  zaman,isim,sira,seviye,exp
 * Zaman: YYYY-MM-DD HH:MM, Europe/Istanbul.
 * CI: node read.js && node push.js genel  (csv geçici, kalıcı state yok)
 *
 *   node read.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PLAYERS = ['Tibax', 'Dose'];
const CSV = path.join(__dirname, 'exp.csv');
const PAGE = 'https://hardmt2.com/efes/tr/ranking/players/';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function nowIstanbul() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date());
  const g = t => parts.find(p => p.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`;
}

function resolveBrowser() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  if (fs.existsSync('/opt/google/chrome/chrome')) {
    return '/opt/google/chrome/chrome';
  }
  try {
    const p = require('playwright-core').chromium.executablePath();
    if (p && fs.existsSync(p)) return p;
  } catch { /* install missing */ }
  throw new Error('Chrome/Chromium bulunamadı (CHROME_PATH veya npx playwright-core install chromium)');
}

function playersFromApi(data) {
  if (!data || data.success !== true || !Array.isArray(data.data) || !data.data.length) {
    throw new Error('beklenen json değil');
  }
  const first = Number(data.meta && data.meta.first_position);
  const base = Number.isFinite(first) && first > 0 ? first : 1;
  const found = {};
  data.data.forEach((p, i) => {
    if (!p || !PLAYERS.includes(p.name)) return;
    const seviye = Number(p.level);
    const exp = Number(p.exp);
    const sira = base + i;
    if (![seviye, exp, sira].every(Number.isFinite)) return;
    found[p.name] = { sira, seviye, exp };
  });
  return found;
}

function parseNumber(text) {
  const n = Number(String(text).replace(/[.\s]/g, '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

function playersFromRows(rows) {
  const found = {};
  rows.forEach((cells, i) => {
    const name = PLAYERS.find(n => cells.includes(n));
    if (!name) return;
    const nums = cells.map(parseNumber).filter(n => Number.isFinite(n));
    const siraCell = parseNumber(cells[0]);
    const sira = Number.isFinite(siraCell) && siraCell > 0 ? siraCell : i + 1;
    const exp = nums.length ? Math.max(...nums) : NaN;
    const seviye = nums.find(n => n > 0 && n < 200 && n !== sira && n !== exp);
    if (![sira, seviye, exp].every(Number.isFinite)) return;
    found[name] = { sira, seviye, exp };
  });
  return found;
}

function descendantPids(root) {
  if (!root) return [];
  const out = spawnSync('ps', ['-eo', 'pid,ppid', '--no-headers'], { encoding: 'utf8' });
  if (out.status !== 0) return [root];
  const kids = new Map();
  for (const line of out.stdout.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p.length < 2) continue;
    const pid = Number(p[0]);
    const ppid = Number(p[1]);
    if (!kids.has(ppid)) kids.set(ppid, []);
    kids.get(ppid).push(pid);
  }
  const acc = [];
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop();
    acc.push(pid);
    for (const c of kids.get(pid) || []) stack.push(c);
  }
  return acc;
}

function reap(pids) {
  const still = () => pids.filter(pid => {
    try { process.kill(pid, 0); return true; } catch { return false; }
  });
  for (const sig of ['SIGTERM', 'SIGKILL']) {
    const left = still();
    if (!left.length) return;
    for (const pid of left) {
      try { process.kill(pid, sig); } catch { /* already gone */ }
    }
    spawnSync('sleep', [sig === 'SIGTERM' ? '0.4' : '0.2']);
  }
}

async function closeContext(context, dataDir) {
  let root = null;
  try {
    const proc = context && context.browser && context.browser() && context.browser().process();
    root = proc && proc.pid;
  } catch { /* close anyway */ }
  const pids = descendantPids(root);
  if (context) {
    try {
      await Promise.race([
        context.close(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('close timeout')), 10000))
      ]);
    } catch {
      reap(pids);
    }
  }
  reap(pids);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* tmp */ }
}

async function readViaBrowser() {
  let chromium;
  try {
    chromium = require('playwright-core').chromium;
  } catch {
    throw new Error('playwright-core yok (npm ci)');
  }
  const executablePath = resolveBrowser();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-rank-chrome-'));
  const context = await chromium.launchPersistentContext(dataDir, {
    executablePath,
    headless: true,
    locale: 'tr-TR',
    userAgent: UA,
    extraHTTPHeaders: { 'Accept-Language': 'tr,en;q=0.8' },
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  try {
    const page = context.pages()[0] || await context.newPage();
    const apiResPromise = page.waitForResponse(
      res => res.ok() && /\/api\/ranking\/players(\?|$)/.test(res.url()),
      { timeout: 20000 }
    ).catch(() => null);
    await page.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const apiRes = await apiResPromise;
    if (apiRes) {
      const found = playersFromApi(await apiRes.json());
      const h = apiRes.headers();
      return {
        found,
        method: 'browser-api',
        cache: h['x-cache'] || h['cf-cache-status'] || '-',
        cacheTtl: h['x-cache-ttl'] || '-',
        rateLimit: `${h['x-ratelimit-remaining'] || '-'}/${h['x-ratelimit-limit'] || '-'}`
      };
    }
    await page.waitForSelector('table tbody tr', { timeout: 20000 });
    const rows = await page.$$eval('table tbody tr', trs =>
      trs.map(tr => [...tr.querySelectorAll('td')].map(td => (td.innerText || '').trim()))
    );
    if (!rows.length) throw new Error('tabloda satır yok');
    return {
      found: playersFromRows(rows),
      method: 'browser-table',
      cache: '-',
      cacheTtl: '-',
      rateLimit: '-/-'
    };
  } finally {
    await closeContext(context, dataDir);
  }
}

function writeCsv(zaman, found) {
  // CI'da kalıcı state yok; push.js son 2 satırı okusun diye bu koşudaki okumayı yazar.
  const lines = ['zaman,isim,sira,seviye,exp'];
  for (const name of PLAYERS) {
    const r = found[name];
    if (!r) continue;
    lines.push(`${zaman},${name},${r.sira},${r.seviye},${r.exp}`);
  }
  fs.writeFileSync(CSV, lines.join('\n') + '\n');
  return Math.max(0, lines.length - 1);
}

async function main() {
  const zaman = nowIstanbul();
  const result = await readViaBrowser();
  const missing = PLAYERS.filter(n => !result.found[n]);
  const csvWrote = writeCsv(zaman, result.found);
  console.log(JSON.stringify({
    ok: missing.length === 0,
    zaman,
    method: result.method,
    players: result.found,
    missing,
    csvWrote,
    cache: result.cache,
    cacheTtl: result.cacheTtl,
    rateLimit: result.rateLimit
  }));
  if (missing.length) process.exitCode = 1;
}

main().catch(err => {
  console.error(err.message || err);
  process.exitCode = 1;
});
