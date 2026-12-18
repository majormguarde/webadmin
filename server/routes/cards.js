'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

const SORTS = {
  cardsid: 'c.CARDSID',
  cardnum: 'c.CARDNUM',
  lname: 'p.LNAME',
  opendate: 'c.OPENDATE'
};

function whereClause(q, status) {
  const conds = [];
  const params = [];
  if (q) {
    conds.push(`(cast(coalesce(c.CARDNUM,0) as varchar(20)) containing ?
                 or (coalesce(p.LNAME,'') || ' ' || coalesce(p.FNAME,'') || ' ' || coalesce(p.SNAME,'') containing ?))`);
    params.push(q, q);
  }
  if (status === '1' || status === '0') {
    conds.push('c.ACTIVED = ?');
    params.push(Number(status));
  }
  return { sql: conds.length ? ' where ' + conds.join(' and ') : '', params };
}

/* --- Список ----------------------------------------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const size = Math.min(Math.max(parseInt(req.query.size, 10) || 25, 1), 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * size;
    const sortKey = SORTS[req.query.sort] || SORTS.cardsid;
    const dir = String(req.query.dir).toLowerCase() === 'asc' ? 'asc' : 'desc';
    const { sql: where, params } = whereClause(String(req.query.q || '').trim(), String(req.query.status || ''));

    const rows = await db.query(
      `select first ${size} skip ${offset}
              c.CARDSID, c.CARDNUM, c.PEOPLEID, c.PROFILEID, c.ACTIVED, c.CARDTYPE,
              c.PASS, c.OPENDATE, c.CLOSEDATE, c.COMMENTS,
              p.LNAME, p.FNAME, p.SNAME, pr.NAME as PROFILE_NAME
       from CARDS c
       left join PEOPLE p on p.PEOPLEID = c.PEOPLEID
       left join PROFILE pr on pr.PROFILEID = c.PROFILEID
       ${where}
       order by ${sortKey} ${dir}`,
      params
    );

    const totalRow = await db.queryOne(
      `select count(*) as CNT from CARDS c
       left join PEOPLE p on p.PEOPLEID = c.PEOPLEID
       ${where}`,
      params
    );

    res.json({ rows, total: totalRow ? Number(totalRow.cnt) : 0, page, size });
  } catch (err) {
    next(err);
  }
});

/* --- Одна карта --------------------------------------------------------------- */
router.get('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });

    const row = await db.queryOne(
      `select c.CARDSID, c.CARDNUM, c.PEOPLEID, c.PROFILEID, c.ACTIVED, c.CARDTYPE,
              c.PASS, c.COMMENTS, c.OPENDATE, c.CLOSEDATE,
              p.LNAME, p.FNAME, p.SNAME, pr.NAME as PROFILE_NAME
       from CARDS c
       left join PEOPLE p on p.PEOPLEID = c.PEOPLEID
       left join PROFILE pr on pr.PROFILEID = c.PROFILEID
       where c.CARDSID = ?`,
      [id]
    );
    if (!row) return res.status(404).json({ error: 'Карта не найдена' });
    res.json({ card: row });
  } catch (err) {
    next(err);
  }
});

/* --- Создание ---------------------------------------------------------------- */
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const cardnum = Number(b.CARDNUM);
    if (!cardnum) return res.status(400).json({ error: 'Укажите номер карты' });

    const row = await db.insertReturning(
      `insert into CARDS (CARDNUM, PEOPLEID, PROFILEID, ACTIVED, CARDTYPE, PASS, COMMENTS, OPENDATE, CLOSEDATE)
       values (?, ?, ?, ?, ?, ?, ?, cast(? as timestamp), cast(? as timestamp))
       returning CARDSID`,
      [
        cardnum,
        b.PEOPLEID ? Number(b.PEOPLEID) : null,
        b.PROFILEID ? Number(b.PROFILEID) : null,
        b.ACTIVED ? Number(b.ACTIVED) : 0,
        b.CARDTYPE ? Number(b.CARDTYPE) : 0,
        b.PASS ? Number(b.PASS) : 0,
        b.COMMENTS || null,
        b.OPENDATE || null,
        b.CLOSEDATE || null
      ]
    );
    res.status(201).json({ CARDSID: row ? row.cardsid : null });
  } catch (err) {
    next(err);
  }
});

/* --- Изменение --------------------------------------------------------------- */
router.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};
    const cardnum = Number(b.CARDNUM);
    if (!cardnum) return res.status(400).json({ error: 'Укажите номер карты' });

    const exists = await db.queryOne('select CARDSID from CARDS where CARDSID = ?', [id]);
    if (!exists) return res.status(404).json({ error: 'Карта не найдена' });

    await db.query(
      `update CARDS set CARDNUM = ?, PEOPLEID = ?, PROFILEID = ?, ACTIVED = ?,
              CARDTYPE = ?, PASS = ?, COMMENTS = ?,
              OPENDATE = cast(? as timestamp), CLOSEDATE = cast(? as timestamp)
       where CARDSID = ?`,
      [
        cardnum,
        b.PEOPLEID ? Number(b.PEOPLEID) : null,
        b.PROFILEID ? Number(b.PROFILEID) : null,
        b.ACTIVED ? Number(b.ACTIVED) : 0,
        b.CARDTYPE ? Number(b.CARDTYPE) : 0,
        b.PASS ? Number(b.PASS) : 0,
        b.COMMENTS || null,
        b.OPENDATE || null,
        b.CLOSEDATE || null,
        id
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* --- Передача карты другому жильцу ------------------------------------------- */
router.post('/:id/transfer', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const peopleId = parseInt(req.body && req.body.PEOPLEID, 10);
    if (!id || !peopleId) return res.status(400).json({ error: 'Выберите жильца' });

    const card = await db.queryOne('select CARDSID, CARDNUM, PEOPLEID from CARDS where CARDSID = ?', [id]);
    if (!card) return res.status(404).json({ error: 'Карта не найдена' });

    const person = await db.queryOne('select PEOPLEID from PEOPLE where PEOPLEID = ?', [peopleId]);
    if (!person) return res.status(404).json({ error: 'Жилец не найден' });

    if (Number(card.peopleid) === peopleId) {
      return res.status(400).json({ error: 'Карта уже числится за этим жильцом' });
    }

    await db.query('update CARDS set PEOPLEID = ? where CARDSID = ?', [peopleId, id]);
    res.json({ ok: true, cardnum: Number(card.cardnum), from: card.peopleid === null ? null : Number(card.peopleid), to: peopleId });
  } catch (err) {
    next(err);
  }
});
/* --- Удаление ---------------------------------------------------------------- */
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    await db.query('delete from CARDS where CARDSID = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
