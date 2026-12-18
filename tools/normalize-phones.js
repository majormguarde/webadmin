/**
 * Нормализация телефонов и удаление дублей.
 *
 *   node tools/normalize-phones.js            # только отчёт
 *   node tools/normalize-phones.js --apply    # применить
 *
 * Правила:
 *  - номер приводится к цифрам; 8XXXXXXXXXX и XXXXXXXXXX (10 цифр) → 7XXXXXXXXXX;
 *  - внутри одного жильца остаётся одна запись на номер: приоритет у IS_PRIMARY,
 *    затем у более «полного» номера, затем у меньшего ID;
 *  - номер у разных жильцов не трогаем: семьи и охрана пользуются одним номером.
 */
const db = require('../server/db');

const APPLY = process.argv.includes('--apply');

function normPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
  else if (d.length === 10) d = '7' + d;
  return d;
}

(async () => {
  const rows = await db.query('select ID, PEOPLEID, PHONE, PHONE_TYPE, IS_PRIMARY from PEOPLE_PHONES order by PEOPLEID, ID');
  console.log('всего телефонов:', rows.length);

  const byPerson = new Map();
  for (const r of rows) {
    const key = normPhone(r.phone);
    if (!byPerson.has(r.peopleid)) byPerson.set(r.peopleid, new Map());
    const m = byPerson.get(r.peopleid);
    if (!m.has(key)) m.set(key, []);
    m.get(key).push(r);
  }

  const toDelete = [];
  const toUpdate = [];
  let changed = 0;

  for (const [, phones] of byPerson) {
    for (const [key, list] of phones) {
      if (!key) continue;
      const sorted = list.slice().sort((a, b) => {
        if (Number(b.is_primary) !== Number(a.is_primary)) return Number(b.is_primary) - Number(a.is_primary);
        const la = String(a.phone || '').replace(/\D/g, '').length;
        const lb = String(b.phone || '').replace(/\D/g, '').length;
        if (lb !== la) return lb - la;
        return Number(a.id) - Number(b.id);
      });
      const keep = sorted[0];
      if (String(keep.phone || '') !== key) { toUpdate.push({ id: keep.id, phone: key }); changed++; }
      for (const dup of sorted.slice(1)) toDelete.push(dup);
    }
  }

  console.log('к удалению (дубли внутри жильца):', toDelete.length);
  console.log('к нормализации номера:', toUpdate.length);

  if (!APPLY) {
    console.log('\nпримеры дублей:');
    for (const d of toDelete.slice(0, 10)) console.log('  жилец', d.peopleid, '|', d.phone, '| ID', d.id);
    console.log('\nзапустите с --apply, чтобы применить');
    process.exit(0);
  }

  let deleted = 0;
  for (const d of toDelete) {
    await db.query('delete from PEOPLE_PHONES where ID = ?', [d.id]);
    deleted++;
  }
  let updated = 0;
  for (const u of toUpdate) {
    await db.query('update PEOPLE_PHONES set PHONE = ? where ID = ?', [u.phone, u.id]);
    updated++;
  }

  // проставляем нормализованное значение во все строки
  const left = await db.query('select ID, PHONE from PEOPLE_PHONES');
  let filled = 0;
  for (const r of left) {
    const norm = normPhone(r.phone);
    if (norm) {
      await db.query('update PEOPLE_PHONES set PHONE_NORM = ? where ID = ?', [norm, r.id]);
      filled++;
    }
  }

  console.log('удалено дублей:', deleted, '| нормализовано номеров:', updated, '| заполнено PHONE_NORM:', filled);
  const total = await db.queryOne('select count(*) as CNT from PEOPLE_PHONES');
  console.log('осталось телефонов:', Number(total.cnt));
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
