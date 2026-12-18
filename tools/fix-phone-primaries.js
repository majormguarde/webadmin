/**
 * Приведение «основного» телефона к одному на жильца + поиск похожих номеров (опечаток).
 *
 *   node tools/fix-phone-primaries.js            # отчёт
 *   node tools/fix-phone-primaries.js --apply    # применить
 */
const db = require('../server/db');

const APPLY = process.argv.includes('--apply');

/* два номера отличаются перестановкой соседних цифр или одной цифрой */
function lookSimilar(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const diff = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
  if (diff.length === 1) return 'одна цифра';
  if (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]) {
    return 'переставлены цифры';
  }
  return false;
}

(async () => {
  const rows = await db.query(
    'select ID, PEOPLEID, PHONE, PHONE_NORM, IS_PRIMARY from PEOPLE_PHONES order by PEOPLEID, ID'
  );

  const byPerson = new Map();
  for (const r of rows) {
    if (!byPerson.has(r.peopleid)) byPerson.set(r.peopleid, []);
    byPerson.get(r.peopleid).push(r);
  }

  /* 1. несколько «основных» */
  const toClear = [];
  for (const [, list] of byPerson) {
    const primaries = list.filter((p) => Number(p.is_primary) === 1);
    if (primaries.length > 1) {
      primaries.sort((a, b) => Number(a.id) - Number(b.id));
      for (const extra of primaries.slice(1)) toClear.push(extra);
    }
  }

  /* 2. похожие номера у одного жильца */
  const similar = [];
  for (const [peopleid, list] of byPerson) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const kind = lookSimilar(list[i].phone_norm, list[j].phone_norm);
        if (kind) similar.push({ peopleid, a: list[i].phone, b: list[j].phone, kind });
      }
    }
  }

  console.log('жильцов с телефонами:', byPerson.size);
  console.log('лишних «основных» к снятию:', toClear.length);
  console.log('похожих пар (возможные опечатки):', similar.length);

  if (similar.length) {
    console.log('\nпохожие номера у одного жильца:');
    for (const s of similar) console.log('  жилец', s.peopleid, '|', s.a, '~', s.b, '|', s.kind);
  }

  if (!APPLY) {
    console.log('\nзапустите с --apply, чтобы оставить по одному «основному»');
    process.exit(0);
  }

  for (const p of toClear) {
    await db.query('update PEOPLE_PHONES set IS_PRIMARY = 0 where ID = ?', [p.id]);
  }
  console.log('\nснято «основной» с записей:', toClear.length);

  const check = await db.query(
    `select PEOPLEID from PEOPLE_PHONES where IS_PRIMARY = 1 group by PEOPLEID having count(*) > 1`
  );
  console.log('жильцов с несколькими «основными» после правки:', check.length);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
