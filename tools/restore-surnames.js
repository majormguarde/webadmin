/*
 * Восстановление фамилии для записей, где в LNAME остался только номер пульта
 * («812», «814», «21»).
 *
 * Источник — дамп исходной базы guarde_old.sql (выгрузка guarde.fdb, Firebird 2.5).
 * В исходной базе рядом с анонимной записью «812» есть записи жильцов этого же
 * пульта с фамилией: «812 Губень», «814 Ваулин». Если у пульта ровно одна
 * фамилия — подставляем её.
 *
 *   node tools/restore-surnames.js            — показать план (dry-run)
 *   node tools/restore-surnames.js --apply    — выполнить
 */
'use strict';

const fs = require('fs');
const db = require('../server/db');

const APPLY = process.argv.includes('--apply');
const srcArg = process.argv.indexOf('--source');
const SOURCE = srcArg > -1 ? process.argv[srcArg + 1] : 'F:/support/alexey/guarde_old.sql';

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

/* номер квартиры из адреса: «кв 92», «помещение 4» -> '92' / '4' */
function apartmentKey(addr) {
  const s = String(addr || '').toUpperCase().replace(/Ё/g, 'Е');
  const m = s.match(/(КВ|ПОМ|ПОМЕЩЕНИЕ)\s*\.?\s*([0-9]{1,4})/);
  return m ? m[2] : '';
}

/* панель -> { surnames: Map(ключ -> как записано), aps: Set(номер квартиры) }
   + адрес самой анонимной записи по её PEOPLEID */
function readPanels(path) {
  const text = fs.readFileSync(path).toString('latin1');
  const panels = new Map();
  const anonAddr = new Map();
  let table = null;

  const addAnon = (id, lname, address) => {
    if (/^\d+$/.test(String(lname || '').trim())) anonAddr.set(Number(id), String(address || ''));
  };

  const add = (lname, address) => {
    const m = String(lname || '').trim().match(/^(\d+)\s+(.+)$/);
    if (!m) return;
    const panel = m[1];
    const raw = m[2].trim();
    const key = raw.split(/\s+/)[0].toUpperCase().replace(/Ё/g, 'Е');
    if (!key) return;
    if (!panels.has(panel)) panels.set(panel, { surnames: new Map(), aps: new Set() });
    const slot = panels.get(panel);
    if (!slot.surnames.has(key)) slot.surnames.set(key, raw);
    const ap = apartmentKey(address);
    if (ap) slot.aps.add(ap);
  };

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const ins = line.match(/^INSERT INTO ([A-Z_0-9]+) \((.*?)\) VALUES \((.*)\);\s*$/);
    if (ins) {
      table = ins[1];
      if (table === 'PEOPLE') {
        const v = parseValues(ins[3]);
        add(win2uni(v[5] || ''), win2uni(v[9] || ''));
        addAnon(v[0], win2uni(v[5] || ''), win2uni(v[9] || ''));
      }
      continue;
    }
    const re = line.match(/^REINSERT \((.*)\);\s*$/);
    if (re && table === 'PEOPLE') {
      const v = parseValues(re[1]);
      add(win2uni(v[5] || ''), win2uni(v[9] || ''));
      addAnon(v[0], win2uni(v[5] || ''), win2uni(v[9] || ''));
    }
  }
  return { panels, anonAddr };
}

async function main() {
  console.log('исходная база:', SOURCE);
  const { panels, anonAddr } = readPanels(SOURCE);
  console.log('пультов с фамилиями:', panels.size);

  const rows = await db.query(
    `select p.PEOPLEID, p.LNAME, p.FNAME, p.ADDRESS, (select count(*) from CARDS c where c.PEOPLEID = p.PEOPLEID) as CARDS_CNT
     from PEOPLE p where p.LNAME similar to '[0-9]+' order by p.PEOPLEID`
  );
  console.log('записей без фамилии в рабочей базе:', rows.length);

  const plan = [];
  let ambiguous = 0;
  let noData = 0;
  let addrMismatch = 0;

  for (const r of rows) {
    const panel = String(r.lname).trim();
    const slot = panels.get(panel);
    if (!slot || !slot.surnames.size) { noData += 1; continue; }
    if (slot.surnames.size > 1) { ambiguous += 1; continue; }

    /* если у записи есть квартира (берём и дамп, и рабочую базу),
       жилец пульта должен быть в той же квартире */
    const ap = apartmentKey(anonAddr.get(Number(r.peopleid)) || r.address);
    if (ap && slot.aps.size && !slot.aps.has(ap)) { addrMismatch += 1; continue; }

    plan.push({ id: Number(r.peopleid), panel, surname: [...slot.surnames.values()][0], cards: Number(r.cards_cnt), ap, fname: r.fname });
  }

  console.log(`  восстановимо: ${plan.length}`);
  console.log(`  несколько фамилий у пульта (не трогаем): ${ambiguous}`);
  console.log(`  адрес не совпал с жильцом пульта: ${addrMismatch}`);
  console.log(`  нет данных в исходной базе: ${noData}`);
  console.log('\nпримеры:');
  for (const p of plan.slice(0, 10)) console.log(`  ${p.id}: «${p.panel}» -> «${p.surname}» (карт ${p.cards})`);

  if (!APPLY) {
    console.log('\nЭто dry-run. Для выполнения: node tools/restore-surnames.js --apply');
    process.exit(0);
  }
  if (!plan.length) process.exit(0);

  for (const p of plan) {
    await db.query('update PEOPLE set LNAME = ? where PEOPLEID = ?', [p.surname, p.id]);
  }
  console.log(`\nобновлено записей: ${plan.length}`);

  const left = await db.queryOne(`select count(*) as c from PEOPLE where LNAME similar to '[0-9]+'`);
  console.log(`осталось записей без фамилии: ${left.c}`);
  process.exit(0);
}

main().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
