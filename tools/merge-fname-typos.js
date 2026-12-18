/*
 * Склейка людей с опечатками в имени: одинаковые фамилия (без служебного
 * номера) и отчество, а имя отличается на одну правку (Левенштейн <= 1).
 * Короткие имена (1-2 символа, инициалы) не трогаем — «О» и «М» это разные люди.
 *
 * По умолчанию dry-run: печатает, что будет склеено.
 *   node tools/merge-fname-typos.js           — только показать
 *   node tools/merge-fname-typos.js --apply   — выполнить
 */
'use strict';

const db = require('../server/db');

const APPLY = process.argv.includes('--apply');

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toUpperCase().replace(/Ё/g, 'Е');

function surname(lname) {
  const s = norm(lname);
  const m = s.match(/^(\d+)\s+(.*)$/);
  return m ? m[2] : s;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 2;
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

async function main() {
  const rows = await db.query('select PEOPLEID, LNAME, FNAME, SNAME from PEOPLE order by PEOPLEID');

  const groups = new Map();
  for (const r of rows) {
    const key = surname(r.lname) + '|' + norm(r.sname);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  const mapping = [];
  for (const [, list] of groups) {
    if (list.length < 2) continue;

    /* кластеры имён по расстоянию <= 1 */
    const names = [...new Set(list.map((r) => norm(r.fname)))].filter(Boolean);
    const clusters = [];
    const used = new Set();
    for (const n of names) {
      if (used.has(n)) continue;
      const cl = [n];
      used.add(n);
      for (const n2 of names) {
        if (used.has(n2)) continue;
        if (n.length >= 4 && n2.length >= 4 && levenshtein(n, n2) <= 1) {
          cl.push(n2);
          used.add(n2);
        }
      }
      clusters.push(cl);
    }

    for (const cl of clusters) {
      if (cl.length < 2) continue;
      const members = list.filter((r) => cl.includes(norm(r.fname)));
      if (members.length < 2) continue;
      const keep = Math.min(...members.map((r) => r.peopleid));
      for (const r of members) {
        if (r.peopleid !== keep) mapping.push({ dup: r.peopleid, keep, lname: r.lname, fname: r.fname, sname: r.sname });
      }
    }
  }

  if (!mapping.length) {
    console.log('Нечего склеивать: похожих имён не найдено.');
    process.exit(0);
  }

  console.log(`Найдено пар с опечаткой в имени: ${mapping.length}`);
  for (const m of mapping) {
    console.log(`  ${m.dup} «${m.lname} | ${m.fname} | ${m.sname}» -> ${m.keep}`);
  }

  if (!APPLY) {
    console.log('\nЭто dry-run. Для выполнения: node tools/merge-fname-typos.js --apply');
    process.exit(0);
  }

  try { await db.query('drop table MIG_FNAME_TYPOS'); } catch (e) { /* таблицы ещё нет */ }
  await db.query('create table MIG_FNAME_TYPOS (DUP_ID integer not null, KEEP_ID integer not null)');
  for (const m of mapping) {
    await db.query('insert into MIG_FNAME_TYPOS (DUP_ID, KEEP_ID) values (?, ?)', [m.dup, m.keep]);
  }

  const before = await db.queryOne('select count(*) as c from PEOPLE');
  const cardsBefore = await db.queryOne('select count(*) as c from CARDS');

  await db.query(`update CARDS c set c.PEOPLEID = (select t.KEEP_ID from MIG_FNAME_TYPOS t where t.DUP_ID = c.PEOPLEID)
                  where exists (select 1 from MIG_FNAME_TYPOS t where t.DUP_ID = c.PEOPLEID)`);

  await db.query(`insert into PEOPLE_CARS (PEOPLEID, CARID)
                  select distinct t.KEEP_ID, pc.CARID
                  from PEOPLE_CARS pc join MIG_FNAME_TYPOS t on t.DUP_ID = pc.PEOPLEID
                  where not exists (select 1 from PEOPLE_CARS x where x.PEOPLEID = t.KEEP_ID and x.CARID = pc.CARID)`);
  await db.query('delete from PEOPLE_CARS where PEOPLEID in (select DUP_ID from MIG_FNAME_TYPOS)');

  await db.query(`update PEOPLE_PHONES ph set ph.PEOPLEID = (select t.KEEP_ID from MIG_FNAME_TYPOS t where t.DUP_ID = ph.PEOPLEID)
                  where exists (select 1 from MIG_FNAME_TYPOS t where t.DUP_ID = ph.PEOPLEID)`);

  await db.query('delete from PEOPLE_PHONES where ID not in (select min(ID) from PEOPLE_PHONES group by PEOPLEID, PHONE)');
  await db.query('delete from PEOPLE_CARS where ID not in (select min(ID) from PEOPLE_CARS group by PEOPLEID, CARID)');

  await db.query(`update PEOPLE p
                  set ADDRESS = (select first 1 d.ADDRESS from PEOPLE d join MIG_FNAME_TYPOS t on t.DUP_ID = d.PEOPLEID
                                 where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.ADDRESS), '') <> ''
                                 order by char_length(d.ADDRESS) desc)
                  where exists (select 1 from MIG_FNAME_TYPOS t join PEOPLE d on d.PEOPLEID = t.DUP_ID
                                where t.KEEP_ID = p.PEOPLEID and coalesce(trim(d.ADDRESS), '') <> ''
                                  and char_length(coalesce(d.ADDRESS, '')) > char_length(coalesce(p.ADDRESS, '')))`);

  await db.query('delete from PEOPLE where PEOPLEID in (select DUP_ID from MIG_FNAME_TYPOS)');
  try { await db.query('drop table MIG_FNAME_TYPOS'); } catch (e) { /* таблицы ещё нет */ }

  const after = await db.queryOne('select count(*) as c from PEOPLE');
  const cardsAfter = await db.queryOne('select count(*) as c from CARDS');
  console.log(`\nPEOPLE: ${before.c} -> ${after.c}; CARDS: ${cardsBefore.c} -> ${cardsAfter.c}`);
  process.exit(0);
}

main().catch((e) => {
  console.error('FAIL', e.message || e);
  process.exit(1);
});
