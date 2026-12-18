'use strict';

/* Правка журнала возможностей (FAQ) из панели.
   После любого изменения пересобирается docs/FEATURES.md. */

const express = require('express');
const db = require('../db');
const faq = require('../faq');

const router = express.Router();

const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

async function nextId(gen) {
  const row = await db.queryOne(`select gen_id(${gen}, 1) as ID from rdb$database`);
  return Number(row.id);
}

async function syncDoc() {
  try {
    return await faq.buildDoc();
  } catch (e) {
    console.error('[faq] не удалось пересобрать журнал:', e.message);
    return null;
  }
}

/* --- Дерево для панели --------------------------------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    res.json({ categories: await faq.tree(), version: faq.VERSION });
  } catch (err) {
    next(err);
  }
});

/* --- Категории ----------------------------------------------------------------- */
router.post('/categories', async (req, res, next) => {
  try {
    const b = req.body || {};
    const title = str(b.TITLE, 120);
    if (!title) return res.status(400).json({ error: 'Укажите название раздела' });

    const icon = str(b.ICON, 60) || 'bi-dot';
    const code = str(b.CODE, 40) || null;
    const maxSort = await db.queryOne('select coalesce(max(SORT), 0) as M from FAQ_CAT');
    const id = await nextId('GEN_FAQ_CAT_ID');

    await db.query(
      'insert into FAQ_CAT (ID, CODE, TITLE, ICON, SORT) values (?, ?, ?, ?, ?)',
      [id, code, title, icon, Number(maxSort.m) + 10]
    );
    const doc = await syncDoc();
    res.status(201).json({ ok: true, ID: id, doc });
  } catch (err) {
    next(err);
  }
});

router.put('/categories/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};
    const title = str(b.TITLE, 120);
    if (!title) return res.status(400).json({ error: 'Укажите название раздела' });

    const row = await db.queryOne('select ID from FAQ_CAT where ID = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Раздел не найден' });

    await db.query(
      'update FAQ_CAT set TITLE = ?, ICON = ? where ID = ?',
      [title, str(b.ICON, 60) || 'bi-dot', id]
    );
    const doc = await syncDoc();
    res.json({ ok: true, doc });
  } catch (err) {
    next(err);
  }
});

router.delete('/categories/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const row = await db.queryOne('select ID from FAQ_CAT where ID = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Раздел не найден' });

    await db.query('delete from FAQ_CAT where ID = ?', [id]);
    const doc = await syncDoc();
    res.json({ ok: true, doc });
  } catch (err) {
    next(err);
  }
});

/* --- Вопросы -------------------------------------------------------------------- */
router.post('/items', async (req, res, next) => {
  try {
    const b = req.body || {};
    const catId = parseInt(b.CAT_ID, 10);
    const question = str(b.QUESTION, 300);
    const answer = str(b.ANSWER, 4000);
    if (!catId) return res.status(400).json({ error: 'Выберите раздел' });
    if (!question) return res.status(400).json({ error: 'Укажите вопрос' });
    if (!answer) return res.status(400).json({ error: 'Укажите ответ' });

    const cat = await db.queryOne('select ID from FAQ_CAT where ID = ?', [catId]);
    if (!cat) return res.status(404).json({ error: 'Раздел не найден' });

    const maxSort = await db.queryOne('select coalesce(max(SORT), 0) as M from FAQ_ITEM where CAT_ID = ?', [catId]);
    const id = await nextId('GEN_FAQ_ITEM_ID');

    await db.query(
      'insert into FAQ_ITEM (ID, CAT_ID, QUESTION, ANSWER, SINCE, SORT) values (?, ?, ?, ?, ?, ?)',
      [id, catId, question, answer, str(b.SINCE, 20) || null, Number(maxSort.m) + 10]
    );
    const doc = await syncDoc();
    res.status(201).json({ ok: true, ID: id, doc });
  } catch (err) {
    next(err);
  }
});

router.put('/items/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};
    const question = str(b.QUESTION, 300);
    const answer = str(b.ANSWER, 4000);
    if (!question) return res.status(400).json({ error: 'Укажите вопрос' });
    if (!answer) return res.status(400).json({ error: 'Укажите ответ' });

    const row = await db.queryOne('select ID, CAT_ID from FAQ_ITEM where ID = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Вопрос не найден' });

    const catId = parseInt(b.CAT_ID, 10) || Number(row.cat_id);
    const cat = await db.queryOne('select ID from FAQ_CAT where ID = ?', [catId]);
    if (!cat) return res.status(404).json({ error: 'Раздел не найден' });

    await db.query(
      'update FAQ_ITEM set CAT_ID = ?, QUESTION = ?, ANSWER = ?, SINCE = ? where ID = ?',
      [catId, question, answer, str(b.SINCE, 20) || null, id]
    );
    const doc = await syncDoc();
    res.json({ ok: true, doc });
  } catch (err) {
    next(err);
  }
});

router.delete('/items/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const row = await db.queryOne('select ID from FAQ_ITEM where ID = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Вопрос не найден' });

    await db.query('delete from FAQ_ITEM where ID = ?', [id]);
    const doc = await syncDoc();
    res.json({ ok: true, doc });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
