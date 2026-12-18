/*
 * Перенос «номера пульта» из PEOPLE.LNAME в CARDS.COMMENTS.
 *
 * В исходной базе (guarde.fdb, Firebird 2.5) каждая карта ссылается на строку
 * PEOPLE, а номер пульта — это ведущее число в PEOPLE.LNAME:
 *     LNAME = «104 Демидов»  ->  пульт 104, фамилия Демидов
 * После склейки дублей в рабочей базе от нескольких пультов остался один,
 * поэтому номер берём из ИСХОДНОЙ базы по номеру карты (CARDS.CARDNUM):
 *     старая CARDS.PEOPLEID -> старая PEOPLE.LNAME -> номер пульта
 *
 * Что делает:
 *   1. читает дамп исходной базы (isql -x, WIN1251) и строит карту «карта -> пульт»;
 *   2. для каждой карты рабочей базы пишет пульт в CARDS.COMMENTS
 *      (если карты нет в исходной базе — берёт число из текущего PEOPLE.LNAME);
 *   3. убирает ведущее число из PEOPLE.LNAME, оставляя фамилию;
 *      записи, где в LNAME только число, не трогает.
 *
 *   node tools/import-card-panels.js                    — показать план (dry-run)
 *   node tools/import-card-panels.js --apply            — выполнить
 *   node tools/import-card-panels.js --source <путь>    — другой дамп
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

function panelOf(lname) {
  const m = String(lname || '').match(/^(\d+)(?:\s|$)/);
  return m ? Number(m[1]) : null;
}

/* --- 1. разбор исходной базы ------------------------------------------------ */
function readSource(path) {
  const text = fs.readFileSync(path).toString('latin1');
  const people = new Map(); /* old PEOPLEID -> { lname, panel } */
  const cardPanel = new Map(); /* CARDNUM -> panel */
  let table = null;
  let cols = [];

  const handle = (values) => {
    const get = (name) => values[cols.indexOf(name)];
    if (table === 'PEOPLE') {
      const lname = win2uni(get('LNAME') || '');
      people.set(Number(get('PEOPLEID')), { lname, panel: panelOf(lname) });
    } else if (table === 'CARDS') {
      const p = people.get(Number(get('PEOPLEID')));
      const cardnum = Number(get('CARDNUM'));
      if (cardnum > 0 && p && p.panel != null && !cardPanel.has(cardnum)) cardPanel.set(cardnum, p.panel);
    }
  };

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const ins = line.match(/^INSERT INTO ([A-Z_0-9]+) \((.*?)\) VALUES \((.*)\);\s*$/);
    if (ins) {
      table = ins[1];
      cols = ins[2].split(',').map((c) => c.trim());
      handle(parseValues(ins[3]));
      continue;
    }
    const re = line.match(/^REINSERT \((.*)\);\s*$/);
    if (re && table && (table === 'PEOPLE' || table === 'CARDS')) handle(parseValues(re[1]));
  }
  return { people, cardPanel };
}

/* --- 2. применение ---------------------------------------------------------- */
async function main() {
  console.log('исходная база:', SOURCE);
  const { people, cardPanel } = readSource(SOURCE);
  console.log(`  строк PEOPLE: ${people.size}, карт с известным пультом: ${cardPanel.size}`);

  const cards = await db.query(
    `select c.CARDSID, c.CARDNUM, c.PEOPLEID, p.LNAME
     from CARDS c left join PEOPLE p on p.PEOPLEID = c.PEOPLEID`
  );

  const plan = new Map(); /* panel -> [CARDSID] */
  let fromSource = 0;
  let fromLname = 0;
  let unknown = 0;

  for (const c of cards) {
    let panel = cardPanel.get(Number(c.cardnum));
    if (panel != null) fromSource += 1;
    else {
      panel = panelOf(c.lname);
      if (panel != null) fromLname += 1;
      else unknown += 1;
    }
    if (panel == null) continue;
    if (!plan.has(panel)) plan.set(panel, []);
    plan.get(panel).push(Number(c.cardsid));
  }

  console.log(`  карт всего: ${cards.length}`);
  console.log(`    пульт из исходной базы: ${fromSource}`);
  console.log(`    пульт из текущего LNAME: ${fromLname}`);
  console.log(`    пульт неизвестен: ${unknown}`);

  const peopleWithNumber = await db.query(
    `select PEOPLEID, LNAME from PEOPLE
     where position(' ', LNAME) > 1
       and substring(LNAME from 1 for position(' ', LNAME) - 1) similar to '[0-9]+'
       and trim(substring(LNAME from position(' ', LNAME) + 1)) <> ''`
  );
  const numberOnly = await db.queryOne(
    `select count(*) as CNT from PEOPLE
     where LNAME similar to '[0-9]%'
       and (position(' ', LNAME) = 0 or trim(substring(LNAME from position(' ', LNAME) + 1)) = '')`
  );
  console.log(`  людей с «номер + фамилия»: ${peopleWithNumber.length} (число будет убрано из LNAME)`);
  console.log(`  людей, где в LNAME только номер: ${numberOnly.cnt} (оставляем как есть)`);

  console.log('\nпримеры:');
  for (const c of cards.slice(0, 5)) {
    const p = cardPanel.get(Number(c.cardnum)) ?? panelOf(c.lname);
    console.log(`  карта ${c.cardnum} (PEOPLEID ${c.peopleid}) -> пульт ${p}`);
  }

  if (!APPLY) {
    console.log('\nЭто dry-run. Для выполнения: node tools/import-card-panels.js --apply');
    process.exit(0);
  }

  /* запись Comments */
  let updated = 0;
  for (const [panel, ids] of plan) {
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      const placeholders = chunk.map(() => '?').join(', ');
      await db.query(`update CARDS set COMMENTS = ? where CARDSID in (${placeholders})`, [String(panel), ...chunk]);
      updated += chunk.length;
    }
  }
  console.log(`\nCARDS.COMMENTS обновлено: ${updated}`);

  /* чистка LNAME */
  await db.query(
    `update PEOPLE
     set LNAME = trim(substring(LNAME from position(' ', LNAME) + 1))
     where position(' ', LNAME) > 1
       and substring(LNAME from 1 for position(' ', LNAME) - 1) similar to '[0-9]+'
       and trim(substring(LNAME from position(' ', LNAME) + 1)) <> ''`
  );
  console.log(`PEOPLE.LNAME очищено: ${peopleWithNumber.length}`);

  /* слипшиеся: «401Салаков» — номер без пробела перед фамилией */
  const glued = await db.query(`select PEOPLEID, LNAME from PEOPLE where LNAME similar to '[0-9]%'`);
  let gluedFixed = 0;
  let gluedCards = 0;
  for (const p of glued) {
    const m = String(p.lname).match(/^(\d+)\s*(.*)$/);
    if (!m) continue;
    const rest = m[2].trim();
    if (!rest) continue; /* в LNAME только номер — по договорённости оставляем */

    const panel = Number(m[1]);
    const cards = await db.query('update CARDS set COMMENTS = ? where PEOPLEID = ? and COMMENTS is null returning CARDSID', [String(panel), p.peopleid]).catch(() => []);
    gluedCards += Array.isArray(cards) ? cards.length : 0;
    await db.query('update PEOPLE set LNAME = ? where PEOPLEID = ?', [rest, p.peopleid]);
    gluedFixed += 1;
  }
  console.log(`слипшихся «номер+фамилия» исправлено: ${gluedFixed}, их карт получило пульт: ${gluedCards}`);

  const after = await db.queryOne('select count(*) as CNT from CARDS where COMMENTS is not null');
  console.log(`карт с заполненным Comments: ${after.cnt}`);
  process.exit(0);
}

main().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
