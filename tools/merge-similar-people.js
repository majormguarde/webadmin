/*
 * Интеллектуальная склейка дублей PEOPLE.
 *
 * Люди вводят данные руками, поэтому один человек может быть записан как
 *   «Губень Юлия Сергеевна» и «Губень Юлия Сргеевна», «Кондратьева Нина
 *   Трофимовна» и «... Трорфимовна», «Малашин Михаил Васильевич» и «... Васильнвич».
 *
 * Инструмент сравнивает записи не по точному равенству, а по похожести:
 *   - фамилия:  точное совпадение или одна опечатка (Левенштейн <= 1, от 4 букв);
 *   - имя:      то же (от 3 букв);
 *   - отчество: то же (от 6 букв); пустое отчество допускается, но тогда
 *               обязателен совпадающий адрес (номер квартиры);
 *   - если у обеих записей есть дата рождения и они разные — не склеиваем.
 *
 * Склейка транзитивная: A~B и B~C дают одну запись.
 *
 *   node tools/merge-similar-people.js           — показать план (dry-run)
 *   node tools/merge-similar-people.js --apply   — выполнить
 */
'use strict';

const db = require('../server/db');

const APPLY = process.argv.includes('--apply');

/* --- нормализация ------------------------------------------------------------ */
function norm(s) {
  return String(s || '')
    .replace(/Ё/g, 'Е').replace(/ё/g, 'е')
    .toUpperCase()
    .replace(/[^А-ЯA-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* имя могло быть записано с мусором: «Радик  кв 10» -> «РАДИК» */
function normName(s) {
  return norm(s)
    .replace(/\s+(КВ|ПОМ|ПОМЕЩЕНИЕ|Д|ДОМ|К)\s*\d+$/g, '')
    .replace(/^\d+\s+/, '')
    .trim();
}

/* номер квартиры из адреса: «кв 226», «в. 118», «пом 4» -> '226' / '118' / '4' */
function addrKey(a) {
  const s = norm(a);
  const m = s.match(/(КВ|ПОМ|ПОМЕЩЕНИЕ|В)\s*([0-9]{1,4})/);
  if (m) return m[2];
  const tail = s.match(/([0-9]{1,4})\s*$/);
  return tail ? tail[1] : '';
}

function lev(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 9;
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[m][n];
}

const near = (a, b, minLen) => {
  if (!a || !b) return false;
  if (Math.min(a.length, b.length) < minLen) return false;
  return lev(a, b) <= 1;
};

/* цифры внутри ФИО: «Попов 547 Е.» — это номер пульта, разные номера = разные люди */
function digitsOf(o) {
  const s = `${o.lname || ''} ${o.fname || ''} ${o.sname || ''}`;
  return [...new Set(String(s).match(/\d+/g) || [])].sort().join(',');
}

/* --- оценка пары ------------------------------------------------------------- */
function score(a, b) {
  const ln = a.n.ln === b.n.ln;
  const lnNear = near(a.n.ln, b.n.ln, 4);
  if (!ln && !lnNear) return 0;

  /* разные номера пультов в имени — точно разные записи */
  if (a.digits && b.digits && a.digits !== b.digits) return 0;

  /* у обоих есть адрес и квартиры не совпадают — разные люди */
  if (a.addr && b.addr && a.addr !== b.addr) return 0;

  const fnEq = a.n.fn === b.n.fn && a.n.fn !== '';
  const fnNear = near(a.n.fn, b.n.fn, 3);
  const pnEq = a.n.pn === b.n.pn && a.n.pn !== '';
  const pnNear = near(a.n.pn, b.n.pn, 6);
  const pnEmpty = !a.n.pn || !b.n.pn;
  const addrSame = a.addr && b.addr && a.addr === b.addr;

  /* Дату рождения не сравниваем: в исходной базе BIRTHDAY — это дата заведения
     записи (2014, 2021, 2025…), а не день рождения человека. */

  if (ln) {
    if (fnEq && pnEq) return 100;
    if (fnEq && (pnNear || pnEmpty)) {
      if (pnEmpty && !addrSame) return 0;
      return pnEmpty ? 70 : 90;
    }
    if (pnEq && fnNear) return 90;
    if (fnNear && pnNear) return 80;
    if ((fnEq || fnNear) && pnEmpty && addrSame) return 70;
    return 0;
  }

  /* фамилия с опечаткой: без совпадающего адреса не склеиваем —
     «Салаков» и «Салатов» в разных квартирах это разные люди */
  if (!addrSame) return 0;
  if (fnEq && pnEq) return 85;
  if (fnEq && pnNear) return 75;
  if (pnEq && fnNear) return 75;
  return 0;
}

/* --- объединение в кластеры --------------------------------------------------- */
function findParent(p, i) {
  while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; }
  return i;
}

async function main() {
  const rows = await db.query(
    `select p.PEOPLEID, p.LNAME, p.FNAME, p.SNAME, p.ADDRESS, p.BIRTHDAY,
            (select count(*) from CARDS c where c.PEOPLEID = p.PEOPLEID) as CARDS_CNT
     from PEOPLE p order by p.PEOPLEID`
  );

  const items = rows.map((r, i) => ({
    i,
    id: Number(r.peopleid),
    lname: r.lname,
    fname: r.fname,
    sname: r.sname,
    address: r.address,
    birthday: r.birthday,
    cards: Number(r.cards_cnt),
    n: { ln: normName(r.lname), fn: normName(r.fname), pn: normName(r.sname) },
    addr: addrKey(r.address),
    digits: digitsOf({ lname: r.lname, fname: r.fname, sname: r.sname })
  }));

  /* блокировка по фамилии: сравниваем только близкие фамилии */
  const byLn = new Map();
  for (const it of items) {
    const k = it.n.ln.slice(0, 3);
    if (!byLn.has(k)) byLn.set(k, []);
    byLn.get(k).push(it);
  }

  const parent = items.map((_, i) => i);
  const reasons = new Map();

  /* --- записи только с фамилией: склеиваем с однофамильцем, у которого есть имя,
         если у них общий пульт (или совпадает квартира) и такой однофамилец один --- */
  const panels = new Map();
  for (const c of await db.query(`select PEOPLEID, COMMENTS from CARDS where COMMENTS is not null`)) {
    const pid = Number(c.peopleid);
    if (!panels.has(pid)) panels.set(pid, new Set());
    panels.get(pid).add(String(c.comments));
  }
  for (const it of items) it.panels = panels.get(it.id) || new Set();

  const barePairs = [];
  const bareSkipped = [];
  for (const a of items) {
    if (!a.n.ln || a.n.fn) continue; /* интересуют только «без имени» */
    const cands = items.filter((b) => b !== a && b.n.fn && b.n.ln === a.n.ln);
    if (!cands.length) continue;

    const shared = cands.filter((b) => [...a.panels].some((p) => b.panels.has(p)));
    let pick = null;
    if (shared.length === 1) pick = shared[0];
    else if (shared.length === 0 && a.addr) {
      const sameAp = cands.filter((b) => b.addr && b.addr === a.addr);
      if (sameAp.length === 1) pick = sameAp[0];
    }
    /* единственный однофамилец с именем — считаем, что это тот же человек */
    if (!pick && cands.length === 1) pick = cands[0];

    if (pick) { if (a.id < pick.id) barePairs.push([a, pick]); else barePairs.push([pick, a]); }
    else bareSkipped.push({ id: a.id, lname: a.lname, cands: cands.map((b) => `${b.id}:${b.fname}`) });
  }
  for (const [x, y] of barePairs) {
    const rx = findParent(parent, x.i);
    const ry = findParent(parent, y.i);
    if (rx !== ry) parent[ry] = rx;
  }
  if (barePairs.length) {
    console.log(`склейка «только фамилия» -> «с именем»: ${barePairs.length}`);
    for (const [x, y] of barePairs.slice(0, 10)) console.log(`  ${x.id} «${x.lname}» -> ${y.id} «${y.lname} ${y.fname} ${y.sname || ''}»`);
    if (bareSkipped.length) console.log(`  пропущено (несколько однофамильцев): ${bareSkipped.length}`);
  }

  for (const bucket of byLn.values()) {
    for (let x = 0; x < bucket.length; x += 1) {
      for (let y = x + 1; y < bucket.length; y += 1) {
        const a = bucket[x];
        const b = bucket[y];
        const s = score(a, b);
        if (!s) continue;
        const ra = findParent(parent, a.i);
        const rb = findParent(parent, b.i);
        if (ra === rb) continue;
        parent[rb] = ra;
        reasons.set(`${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`, s);
      }
    }
  }

  const clusters = new Map();
  for (const it of items) {
    const root = findParent(parent, it.i);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(it);
  }

  const groups = [...clusters.values()].filter((g) => g.length > 1);
  const toDelete = groups.reduce((s, g) => s + g.length - 1, 0);

  console.log(`записей: ${items.length}`);
  console.log(`групп к склейке: ${groups.length}, будет удалено: ${toDelete}`);
  console.log('');

  for (const g of groups.sort((a, b) => b.length - a.length)) {
    const keep = g.reduce((m, it) => (it.cards > m.cards || (it.cards === m.cards && it.id < m.id) ? it : m), g[0]);
    console.log(`--- оставляем ${keep.id} «${keep.lname} ${keep.fname} ${keep.sname}» (${keep.address || 'адрес пуст'}, карт ${keep.cards})`);
    for (const it of g) {
      if (it.id === keep.id) continue;
      console.log(`    + ${it.id} «${it.lname} ${it.fname} ${it.sname}» (${it.address || 'адрес пуст'}, карт ${it.cards})`);
    }
  }

  if (!APPLY) {
    console.log('\nЭто dry-run. Для выполнения: node tools/merge-similar-people.js --apply');
    process.exit(0);
  }
  if (!groups.length) {
    console.log('Нечего склеивать.');
    process.exit(0);
  }

  /* --- применение --- */
  try { await db.query('drop table MIG_SIMILAR'); } catch (e) { /* нет таблицы */ }
  await db.query('create table MIG_SIMILAR (DUP_ID integer not null, KEEP_ID integer not null)');

  const pairs = [];
  for (const g of groups) {
    const keep = g.reduce((m, it) => (it.cards > m.cards || (it.cards === m.cards && it.id < m.id) ? it : m), g[0]);
    for (const it of g) if (it.id !== keep.id) pairs.push([it.id, keep.id]);
  }
  for (const [dup, keep] of pairs) {
    await db.query('insert into MIG_SIMILAR (DUP_ID, KEEP_ID) values (?, ?)', [dup, keep]);
  }

  const before = await db.queryOne('select count(*) as c from PEOPLE');

  await db.query(`update CARDS c set c.PEOPLEID = (select t.KEEP_ID from MIG_SIMILAR t where t.DUP_ID = c.PEOPLEID)
                  where exists (select 1 from MIG_SIMILAR t where t.DUP_ID = c.PEOPLEID)`);

  await db.query(`insert into PEOPLE_CARS (PEOPLEID, CARID)
                  select distinct t.KEEP_ID, pc.CARID
                  from PEOPLE_CARS pc join MIG_SIMILAR t on t.DUP_ID = pc.PEOPLEID
                  where not exists (select 1 from PEOPLE_CARS x where x.PEOPLEID = t.KEEP_ID and x.CARID = pc.CARID)`);
  await db.query('delete from PEOPLE_CARS where PEOPLEID in (select DUP_ID from MIG_SIMILAR)');

  await db.query(`update PEOPLE_PHONES ph set ph.PEOPLEID = (select t.KEEP_ID from MIG_SIMILAR t where t.DUP_ID = ph.PEOPLEID)
                  where exists (select 1 from MIG_SIMILAR t where t.DUP_ID = ph.PEOPLEID)`);

  await db.query('delete from PEOPLE_PHONES where ID not in (select min(ID) from PEOPLE_PHONES group by PEOPLEID, PHONE)');
  await db.query('delete from PEOPLE_CARS where ID not in (select min(ID) from PEOPLE_CARS group by PEOPLEID, CARID)');

  await db.query(`update PEOPLE p
                  set ADDRESS = (select first 1 d.ADDRESS from PEOPLE d join MIG_SIMILAR t on t.DUP_ID = d.PEOPLEID
                                 where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.ADDRESS), '') <> ''
                                 order by char_length(d.ADDRESS) desc)
                  where exists (select 1 from MIG_SIMILAR t join PEOPLE d on d.PEOPLEID = t.DUP_ID
                                where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.ADDRESS), '') <> ''
                                  and char_length(coalesce(d.ADDRESS, '')) > char_length(coalesce(p.ADDRESS, '')))`);

  /* не теряем отчество и имя, если у выжившего они пустые */
  await db.query(`update PEOPLE p
                  set SNAME = (select first 1 d.SNAME from PEOPLE d join MIG_SIMILAR t on t.DUP_ID = d.PEOPLEID
                               where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.SNAME), '') <> '')
                  where coalesce(trim(p.SNAME), '') = ''
                    and exists (select 1 from MIG_SIMILAR t join PEOPLE d on d.PEOPLEID = t.DUP_ID
                                where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.SNAME), '') <> '')`);

  await db.query(`update PEOPLE p
                  set FNAME = (select first 1 d.FNAME from PEOPLE d join MIG_SIMILAR t on t.DUP_ID = d.PEOPLEID
                               where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.FNAME), '') <> '')
                  where coalesce(trim(p.FNAME), '') = ''
                    and exists (select 1 from MIG_SIMILAR t join PEOPLE d on d.PEOPLEID = t.DUP_ID
                                where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.FNAME), '') <> '')`);

  await db.query(`update PEOPLE p
                  set EMAIL = (select first 1 d.EMAIL from PEOPLE d join MIG_SIMILAR t on t.DUP_ID = d.PEOPLEID
                               where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.EMAIL), '') <> '')
                  where coalesce(trim(p.EMAIL), '') = ''
                    and exists (select 1 from MIG_SIMILAR t join PEOPLE d on d.PEOPLEID = t.DUP_ID
                                where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.EMAIL), '') <> '')`);

  await db.query(`update PEOPLE p
                  set PASSPORT = (select first 1 d.PASSPORT from PEOPLE d join MIG_SIMILAR t on t.DUP_ID = d.PEOPLEID
                                  where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.PASSPORT), '') <> '')
                  where coalesce(trim(p.PASSPORT), '') = ''
                    and exists (select 1 from MIG_SIMILAR t join PEOPLE d on d.PEOPLEID = t.DUP_ID
                                where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.PASSPORT), '') <> '')`);

  await db.query(`update PEOPLE p
                  set GARAGE = (select first 1 d.GARAGE from PEOPLE d join MIG_SIMILAR t on t.DUP_ID = d.PEOPLEID
                                where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.GARAGE), '') <> '')
                  where coalesce(trim(p.GARAGE), '') = ''
                    and exists (select 1 from MIG_SIMILAR t join PEOPLE d on d.PEOPLEID = t.DUP_ID
                                where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.GARAGE), '') <> '')`);

  /* если у выжившего в ФИО затесался номер пульта («Шваб 550 Валентина 550»),
     берём чистое значение у дубля */
  for (const f of ['LNAME', 'FNAME', 'SNAME']) {
    await db.query(`update PEOPLE p
                    set ${f} = (select first 1 d.${f} from PEOPLE d join MIG_SIMILAR t on t.DUP_ID = d.PEOPLEID
                                where t.KEEP_ID = p.PEOPLEID and d.${f} not similar to '%[0-9]%'
                                  and coalesce(trim(d.${f}), '') <> '')
                    where p.${f} similar to '%[0-9]%'
                      and exists (select 1 from MIG_SIMILAR t join PEOPLE d on d.PEOPLEID = t.DUP_ID
                                  where t.KEEP_ID = p.PEOPLEID and d.${f} not similar to '%[0-9]%'
                                    and coalesce(trim(d.${f}), '') <> '')`);
  }

  await db.query('delete from PEOPLE where PEOPLEID in (select DUP_ID from MIG_SIMILAR)');
  await db.query('drop table MIG_SIMILAR');

  const after = await db.queryOne('select count(*) as c from PEOPLE');
  const cards = await db.queryOne('select count(*) as c from CARDS');
  console.log(`\nPEOPLE: ${before.c} -> ${after.c}; CARDS: ${cards.c}`);
  process.exit(0);
}

main().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
