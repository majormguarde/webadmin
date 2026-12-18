/*
 * Сверка «номер карты -> номер пульта» с исходной базой.
 * Цепочка в исходной базе: CARDS.CARDNUM -> CARDS.PEOPLEID -> PEOPLE.LNAME,
 * где номер пульта — ведущее число: «104 Демидов», « 568 Алейников», «401Салаков», «812».
 *
 *   node tools/verify-card-panels.js          — только показать расхождения
 *   node tools/verify-card-panels.js --fix    — записать верные пульты в CARDS.COMMENTS
 *
 * Путь к дампу исходной базы: --source <файл>, по умолчанию F:/support/alexey/guarde_old.sql
 */
'use strict';

const fs = require('fs');
const db = require('F:/support/alexey/admin/server/db');

const FIX = process.argv.includes('--fix');
const srcArg = process.argv.indexOf('--source');
const SOURCE = srcArg > -1 ? process.argv[srcArg + 1] : 'F:/support/alexey/guarde_old.sql';
const buf = fs.readFileSync(SOURCE);

function win2uni(s) {
  const map = new Uint16Array(256);
  for (let i = 0; i < 256; i += 1) map[i] = i;
  for (let i = 0xC0; i <= 0xFF; i += 1) map[i] = 0x0410 + (i - 0xC0);
  map[0xA8] = 0x0401;
  map[0xB8] = 0x0451;
  let out = '';
  for (let i = 0; i < s.length; i += 1) out += String.fromCharCode(map[s.charCodeAt(i)]);
  return out;
}
function parseValues(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (s[i] === ' ' || s[i] === ',') i += 1;
    if (i >= s.length) break;
    if (s[i] === "'") {
      let v = '';
      i += 1;
      while (i < s.length) {
        if (s[i] === "'" && s[i + 1] === "'") { v += "'"; i += 2; continue; }
        if (s[i] === "'") { i += 1; break; }
        v += s[i];
        i += 1;
      }
      out.push(v);
    } else {
      let v = '';
      while (i < s.length && s[i] !== ',') { v += s[i]; i += 1; }
      out.push(v.trim());
    }
  }
  return out;
}

const people = new Map();
const cardToPeople = new Map();
let table = null;
let cols = [];
for (const raw of buf.toString('latin1').split('\n')) {
  const line = raw.trim();
  const ins = line.match(/^INSERT INTO ([A-Z_0-9]+) \((.*?)\) VALUES \((.*)\);\s*$/);
  if (ins) { table = ins[1]; cols = ins[2].split(',').map((c) => c.trim()); add(parseValues(ins[3])); continue; }
  const re = line.match(/^REINSERT \((.*)\);\s*$/);
  if (re && table) add(parseValues(re[1]));
}
function add(v) {
  const get = (n) => v[cols.indexOf(n)];
  if (table === 'PEOPLE') people.set(Number(get('PEOPLEID')), win2uni(get('LNAME') || ''));
  if (table === 'CARDS') cardToPeople.set(Number(get('CARDNUM')), Number(get('PEOPLEID')));
}

/* « 568 Алейников» -> 568, «401Салаков» -> 401, «104 Демидов» -> 104 */
function panelOf(lname) {
  const s = String(lname || '').trim();
  const m = s.match(/^(\d+)(?=\s|[^\d\s]|$)/);
  return m ? m[1] : null;
}

(async () => {
  const rows = await db.query('select CARDSID, CARDNUM, COMMENTS from CARDS');
  const ok = [];
  const wrong = [];
  const unknown = [];

  for (const r of rows) {
    const oldPid = cardToPeople.get(Number(r.cardnum));
    const expected = oldPid != null ? panelOf(people.get(oldPid)) : null;
    if (!expected) { unknown.push(r); continue; }
    if (String(r.comments) === expected) ok.push(r);
    else wrong.push({ cardsid: Number(r.cardsid), cardnum: Number(r.cardnum), now: r.comments, expected });
  }

  console.log('карт:', rows.length);
  console.log('  совпало с исходной базой:', ok.length);
  console.log('  расхождений:', wrong.length);
  console.log('  нет данных о пульте в исходной:', unknown.length);
  if (wrong.length) console.log('  расхождения:', JSON.stringify(wrong));
  if (unknown.length) console.log('  без данных:', JSON.stringify(unknown.map((u) => ({ id: u.cardsid, num: u.cardnum, now: u.comments }))));

  if (FIX && wrong.length) {
    for (const w of wrong) {
      await db.query('update CARDS set COMMENTS = ? where CARDSID = ?', [String(w.expected), w.cardsid]);
    }
    console.log(`\nисправлено карт: ${wrong.length}`);
  }
  process.exit(0);
})();
