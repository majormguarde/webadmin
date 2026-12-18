/**
 * Синхронизация генераторов с данными: генератор не должен отставать от max(ID).
 *
 *   node tools/sync-generators.js            # только отчёт
 *   node tools/sync-generators.js --apply    # исправить
 *
 * Зачем: при восстановлении базы из SQL-дампа (isql) значения генераторов не
 * восстанавливаются, и первый же INSERT получает ID, который уже занят —
 * «violation of PRIMARY or UNIQUE KEY constraint».
 *
 * В базе есть процедура RESTORE_GENERATORS, но она попутно вызывает
 * CORRECT_CONTR и меняет SCHED/SCHED_MODE. Этот скрипт трогает только генераторы.
 */
const db = require('../server/db');

const APPLY = process.argv.includes('--apply');

async function collect() {
  const triggers = await db.query(
    `select trim(rdb$relation_name) as rel, cast(rdb$trigger_source as varchar(8000)) as src
     from rdb$triggers where rdb$system_flag = 0 and rdb$trigger_source is not null`
  );

  const links = new Map();
  for (const t of triggers) {
    const src = String(t.src || '');
    const re = /new\.([A-Z0-9_$]+)\s*=\s*gen_id\(\s*([A-Z0-9_$]+)/gi;
    let m;
    while ((m = re.exec(src)) !== null) {
      const item = { table: String(t.rel).toUpperCase(), column: m[1].toUpperCase(), gen: m[2].toUpperCase() };
      links.set(`${item.table}.${item.column}.${item.gen}`, item);
    }
  }
  return [...links.values()];
}

(async () => {
  const links = await collect();
  const problems = [];

  for (const l of links) {
    const r1 = await db.queryOne(`select max(${l.column}) as M from ${l.table}`);
    const maxVal = r1 && r1.m !== null ? Number(r1.m) : 0;
    const r2 = await db.queryOne(`select gen_id(${l.gen}, 0) as G from rdb$database`);
    const genVal = Number(r2.g);
    if (genVal < maxVal) problems.push({ ...l, maxVal, genVal });
  }

  console.log('связок «таблица.колонка → генератор»:', links.length);
  console.log('генераторов отстаёт от данных:', problems.length);

  for (const p of problems) {
    console.log(`  ${p.gen.padEnd(24)} ${p.table}.${p.column}: ${p.genVal} → ${p.maxVal}`);
  }

  if (!problems.length) {
    console.log('\nвсё в порядке, исправлять нечего');
    process.exit(0);
  }

  if (!APPLY) {
    console.log('\nзапустите с --apply, чтобы исправить');
    process.exit(0);
  }

  for (const p of problems) {
    await db.query(`set generator ${p.gen} to ${p.maxVal}`);
  }
  console.log('\nисправлено генераторов:', problems.length);

  /* контроль */
  let left = 0;
  for (const l of links) {
    const r1 = await db.queryOne(`select max(${l.column}) as M from ${l.table}`);
    const maxVal = r1 && r1.m !== null ? Number(r1.m) : 0;
    const r2 = await db.queryOne(`select gen_id(${l.gen}, 0) as G from rdb$database`);
    if (Number(r2.g) < maxVal) { left++; console.log('  всё ещё отстаёт:', l.gen); }
  }
  console.log('после правки отстающих генераторов:', left);

  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
