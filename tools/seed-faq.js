/**
 * Первичное наполнение FAQ из журнала public/js/features-data.js.
 *
 *   node tools/seed-faq.js           # только отчёт
 *   node tools/seed-faq.js --apply   # записать в базу
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const db = require('../server/db');

const APPLY = process.argv.includes('--apply');
const dataPath = path.join(__dirname, '..', 'public', 'js', 'features-data.js');

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(dataPath, 'utf8'), sandbox);
const data = sandbox.window.FEATURES;

(async () => {
  const existCat = await db.queryOne('select count(*) as CNT from FAQ_CAT');
  const existItem = await db.queryOne('select count(*) as CNT from FAQ_ITEM');
  console.log('в базе: категорий', Number(existCat.cnt), ', вопросов', Number(existItem.cnt));
  console.log('в журнале: категорий', data.categories.length, ', вопросов',
    data.categories.reduce((s, c) => s + c.items.length, 0));

  if (!APPLY) { console.log('\nзапустите с --apply, чтобы залить журнал в базу'); process.exit(0); }

  if (Number(existCat.cnt) > 0 && Number(existItem.cnt) > 0) {
    console.log('в базе уже есть данные — наполнение пропущено');
    process.exit(0);
  }

  /* вопросы отсутствуют — чистим категории, чтобы не было дублей от прошлых прогонов */
  if (Number(existItem.cnt) === 0 && Number(existCat.cnt) > 0) {
    await db.query('delete from FAQ_CAT');
    await db.query('delete from FAQ_ITEM');
  }

  let sort = 0;
  for (const c of data.categories) {
    sort += 10;
    const catId = (await db.queryOne('select gen_id(GEN_FAQ_CAT_ID, 1) as ID from rdb$database')).id;
    await db.query(
      'insert into FAQ_CAT (ID, CODE, TITLE, ICON, SORT) values (?, ?, ?, ?, ?)',
      [catId, c.id, c.title, c.icon || 'bi-dot', sort]
    );
    let isort = 0;
    for (const it of c.items) {
      isort += 10;
      const itemId = (await db.queryOne('select gen_id(GEN_FAQ_ITEM_ID, 1) as ID from rdb$database')).id;
      await db.query(
        'insert into FAQ_ITEM (ID, CAT_ID, QUESTION, ANSWER, SINCE, SORT) values (?, ?, ?, ?, ?, ?)',
        [itemId, catId, it.q, it.a, it.since || null, isort]
      );
    }
  }

  const cats = await db.queryOne('select count(*) as CNT from FAQ_CAT');
  const items = await db.queryOne('select count(*) as CNT from FAQ_ITEM');
  console.log('залито: категорий', Number(cats.cnt), ', вопросов', Number(items.cnt));
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
