#!/usr/bin/env node
'use strict';
/*
 * EXP okumalarını Firebase'e yazar: rooms/_exp_<oda>/readings/<t>_<isim>
 *
 *   node push.js                       -> exp.csv'nin son 2 satırı, oda "genel"
 *   node push.js test                  -> aynı, oda "test"
 *   node push.js test "2026-12-02 13:15,Tibax,23,81,181892149"
 *   node push.js genel --dry           -> yazmadan ne gideceğini gösterir
 *
 * CSV: zaman,isim,sira,seviye,exp   (zaman İstanbul saati, "YYYY-MM-DD HH:MM[:SS]")
 * Anahtar zaman+isim olduğu için aynı satırı iki kez göndermek kopya yaratmaz (PUT).
 */
const fs = require('fs');
const path = require('path');

const DB = 'https://metin-zamanlayici-default-rtdb.europe-west1.firebasedatabase.app';
const CSV = path.join(__dirname, 'exp.csv');
const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000; // Türkiye 2016'dan beri sabit UTC+3

function parseTime(text) {
  const m = String(text).trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - ISTANBUL_OFFSET_MS;
  const n = Number(text);
  if (Number.isFinite(n) && n > 1e12) return n; // zaten ms
  throw new Error('zaman okunamadı: ' + text);
}

function parseLine(line) {
  const cells = String(line).trim().split(',').map(s => s.trim());
  if (cells.length < 5) throw new Error('5 sütun lazım (zaman,isim,sira,seviye,exp): ' + line);
  const [time, name, rank, level, exp] = cells;
  const reading = {
    t: parseTime(time),
    name: name.replace(/[^0-9A-Za-zÇĞİÖŞÜçğıöşü _.-]/g, '').slice(0, 20),
    rank: Number(rank),
    level: Number(level),
    exp: Number(exp)
  };
  for (const k of ['rank', 'level', 'exp']) {
    if (!Number.isFinite(reading[k])) throw new Error(k + ' sayı değil: ' + line);
  }
  if (!reading.name) throw new Error('isim boş: ' + line);
  return reading;
}

function lastLines(file, count) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  return lines.filter(l => !/^zaman\s*,/i.test(l)).slice(-count);
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const rest = args.filter(a => a !== '--dry');
  const room = ((rest[0] || 'genel').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)) || 'genel';
  const lines = rest[1] ? [rest[1]] : lastLines(CSV, 2);
  if (!lines.length) throw new Error('gönderilecek satır yok');
  let failed = 0;
  for (const line of lines) {
    const r = parseLine(line);
    const key = r.t + '_' + r.name.replace(/[ .]/g, '_');
    const url = `${DB}/rooms/_exp_${room}/readings/${encodeURIComponent(key)}.json`;
    if (dry) { console.log('[dry] PUT', url, JSON.stringify(r)); continue; }
    const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) });
    const body = await res.text();
    if (res.ok) console.log('ok', room, key, body);
    else { failed++; console.error('HATA', res.status, key, body); }
  }
  process.exitCode = failed ? 1 : 0;
}

main().catch(error => { console.error(error.message || error); process.exitCode = 1; });
