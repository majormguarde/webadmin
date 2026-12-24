'use strict';

/*
 * Паркоместа: перенос привязок из текстового поля PEOPLE.GARAGE
 * в таблицу связей PEOPLE_GARAGE (GARAGE + PEOPLE_GARAGE уже есть в базе Guardee).
 *
 * Парсим типичные значения:
 *   "168"            → место 168
 *   "135,136,226"    → 135, 136, 226
 *   "23.24"          → 23, 24
 *   "235 236"        → 235, 236
 *   "101 и 53"       → 101, 53
 *   "33/79"          → 33, 79 (помечаем как неоднозначное)
 *   "1-145"          → линия 1, место 145
 *   "154 аренда"     → 154 (в примечание пишем «аренда»)
 *   "162 съём"       → 162 (в примечание пишем «съём»)
 * Пропускаем: "нет", "-", "мойка", номера квартир, госномера машин и т. п.
 *
 * Запуск:  node tools/migrate-parking.js            — показать план
 *          node tools/migrate-parking.js --apply    — записать в базу
 */

const db = require('../server/db');

const APPLY = process.argv.includes('--apply');

const WORDS_OK = /\b(и|аренда|аренд|съём|съем|сдается|сдаётся)\b/i;

function parseGarageText(text) {
  const raw = String(text || '').trim();
  const res = { pairs: [], note: '', skip: null, ambiguous: false };
  if (!raw) { res.skip = 'пусто'; return res; }
  if (/^(нет|-|—|н\/д)$/i.test(raw)) { res.skip = 'нет'; return res; }

  const clean = raw.replace(/№/g, ' ').replace(/\s+/g, ' ').trim();

  /* «1-145» — линия 1, место 145 */
  const mLine = clean.match(/^(\d{1,2})\s*-\s*(\d{1,4})$/);
  if (mLine) {
    res.pairs.push({ line: Number(mLine[1]), number: mLine[2] });
    return res;
  }

  /* Слова-примечания убираем, остальные буквы => непонятно, пропускаем */
  let rest = clean;
  let note = '';
  if (/аренда|аренд/i.test(rest)) note = 'аренда';
  if (/съём|съем/i.test(rest)) note = 'съём';
  rest = rest
    .replace(/аренда|аренд|съём|съем|сдается|сдаётся/gi, ' ')
    .replace(/(^|\s)и(\s|$)/gi, ' ')
    .trim();
  if (/[A-Za-zА-Яа-яЁё]/.test(rest)) { res.skip = 'слова'; return res; }

  const nums = rest.match(/\d+/g) || [];
  if (!nums.length) { res.skip = 'нет цифр'; return res; }

  if (/\/|-/.test(rest)) res.ambiguous = true;
  for (const n of nums) res.pairs.push({ line: 0, number: String(Number(n)) });
  res.note = note;
  return res;
}

async function main() {
  const garages = await db.query('select GARAGEID, trim(NUMBER) as NUMBER, coalesce(LINE, 0) as LINE from GARAGE order by GARAGEID');
  const byNumLine = new Map();
  const byNum = new Map();
  for (const g of garages) {
    const num = String(g.number).trim();
    byNumLine.set(num + '|' + Number(g.line), g.garageid);
    if (!byNum.has(num)) byNum.set(num, g.garageid);
  }

  const people = await db.query(
    "select PEOPLEID, LNAME, FNAME, SNAME, trim(GARAGE) as GARAGE from PEOPLE where coalesce(trim(GARAGE), '') <> '' order by PEOPLEID"
  );

  const plan = [];
  const skipped = [];
  const unmatched = [];
  const ambiguous = [];

  for (const p of people) {
    const parsed = parseGarageText(p.garage);
    if (parsed.skip) { skipped.push({ peopleid: p.peopleid, name: `${p.lname} ${p.fname} ${p.sname || ''}`.trim(), value: p.garage, why: parsed.skip }); continue; }
    for (const pair of parsed.pairs) {
      const gid = byNumLine.get(pair.number + '|' + pair.line) || (pair.line === 0 ? byNum.get(pair.number) : null);
      if (!gid) { unmatched.push({ peopleid: p.peopleid, name: `${p.lname} ${p.fname} ${p.sname || ''}`.trim(), value: p.garage, number: pair.number }); continue; }
      plan.push({ peopleid: p.peopleid, garageid: gid, note: parsed.note || null });
      if (parsed.ambiguous) ambiguous.push({ peopleid: p.peopleid, name: `${p.lname} ${p.fname} ${p.sname || ''}`.trim(), value: p.garage, garageid: gid });
    }
  }

  /* убираем повторы (человек + место) */
  const seen = new Set();
  const unique = plan.filter((x) => {
    const k = x.peopleid + '|' + x.garageid;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  console.log('помещений (GARAGE):', garages.length);
  console.log('людей с непустым PEOPLE.GARAGE:', people.length);
  console.log('связок к созданию:', unique.length, '| уникальных людей:', new Set(unique.map((x) => x.peopleid)).size);
  console.log('пропущено значений:', skipped.length, '| неизвестных номеров:', unmatched.length, '| неоднозначных:', ambiguous.length);

  if (skipped.length) {
    console.log('\nПРОПУЩЕНЫ (не похоже на номер паркоместа):');
    for (const s of skipped) console.log(`  ${s.peopleid} ${s.name}: «${s.value}» (${s.why})`);
  }
  if (unmatched.length) {
    console.log('\nНЕ НАЙДЕНЫ В GARAGE:');
    for (const s of unmatched) console.log(`  ${s.peopleid} ${s.name}: «${s.value}» → место ${s.number}`);
  }
  if (ambiguous.length) {
    console.log('\nНЕОДНОЗНАЧНЫЕ (взяты оба числа):');
    for (const s of ambiguous) console.log(`  ${s.peopleid} ${s.name}: «${s.value}» → GARAGEID ${s.garageid}`);
  }

  if (!APPLY) {
    console.log('\nЭто план. Для записи в базу запустите с ключом --apply');
    return;
  }

  let inserted = 0;
  let existed = 0;
  await db.transaction(async (tx) => {
    for (const link of unique) {
      const cur = await tx.query('select ID from PEOPLE_GARAGE where PEOPLEID = ? and GARAGEID = ?', [link.peopleid, link.garageid]);
      if (cur.length) { existed++; continue; }
      await tx.query(
        'insert into PEOPLE_GARAGE (PEOPLEID, GARAGEID, REGISTR, STATUS, NOTES) values (?, ?, null, 0, ?)',
        [link.peopleid, link.garageid, link.note ? ('перенос из карточки: ' + link.note).slice(0, 255) : 'перенос из карточки']
      );
      inserted++;
    }
  });
  console.log(`\nЗАПИСАНО: связок ${inserted}, уже было ${existed}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error('ОШИБКА:', e.message); process.exit(1); });
