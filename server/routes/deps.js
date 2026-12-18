'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

/* --- Список отделов ----------------------------------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const where = q ? ' where (coalesce(d.NAME,\'\') containing ?)' : '';
    const params = q ? [q] : [];

    const rows = await db.query(
      `select d.DEPID, d.NAME, d.PARENTID, d.PROFID, d.EMAIL, d.DAYS, d.HOSTELFLOOR,
              d.DELAY, d.FNOTICE,
              p.NAME as PARENT_NAME,
              pr.NAME as PROFILE_NAME,
              (select count(*) from PEOPLE pe where pe.DEPID = d.DEPID) as PEOPLE_CNT
       from DEP d
       left join DEP p on p.DEPID = d.PARENTID
       left join PROFILE pr on pr.PROFILEID = d.PROFID
       ${where}
       order by d.NAME`,
      params
    );
    res.json({ rows, total: rows.length });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const row = await db.queryOne(
      `select d.DEPID, d.NAME, d.PARENTID, d.PROFID, d.EMAIL, d.DAYS, d.HOSTELFLOOR, d.DELAY, d.FNOTICE
       from DEP d where d.DEPID = ?`,
      [id]
    );
    if (!row) return res.status(404).json({ error: 'Отдел не найден' });
    const people = await db.queryOne('select count(*) as CNT from PEOPLE where DEPID = ?', [id]);
    res.json({ dep: row, peopleCount: Number(people.cnt) });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!String(b.NAME || '').trim()) return res.status(400).json({ error: 'Укажите название отдела' });

    const row = await db.insertReturning(
      `insert into DEP (NAME, PARENTID, PROFID, EMAIL, DAYS, HOSTELFLOOR, DELAY, FNOTICE)
       values (?, ?, ?, ?, ?, ?, ?, ?) returning DEPID`,
      [
        String(b.NAME).trim(),
        b.PARENTID ? Number(b.PARENTID) : 0,
        b.PROFID ? Number(b.PROFID) : null,
        b.EMAIL || null,
        b.DAYS !== undefined && b.DAYS !== '' ? Number(b.DAYS) : 31,
        b.HOSTELFLOOR !== undefined && b.HOSTELFLOOR !== '' ? Number(b.HOSTELFLOOR) : -1,
        b.DELAY !== undefined && b.DELAY !== '' ? Number(b.DELAY) : 0,
        b.FNOTICE ? Number(b.FNOTICE) : 0
      ]
    );
    res.status(201).json({ DEPID: row ? row.depid : null });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};
    if (!String(b.NAME || '').trim()) return res.status(400).json({ error: 'Укажите название отдела' });

    const exists = await db.queryOne('select DEPID from DEP where DEPID = ?', [id]);
    if (!exists) return res.status(404).json({ error: 'Отдел не найден' });

    if (b.PARENTID && Number(b.PARENTID) === id) {
      return res.status(400).json({ error: 'Отдел не может быть родителем сам себе' });
    }

    await db.query(
      `update DEP set NAME = ?, PARENTID = ?, PROFID = ?, EMAIL = ?, DAYS = ?,
              HOSTELFLOOR = ?, DELAY = ?, FNOTICE = ?
       where DEPID = ?`,
      [
        String(b.NAME).trim(),
        b.PARENTID ? Number(b.PARENTID) : 0,
        b.PROFID ? Number(b.PROFID) : null,
        b.EMAIL || null,
        b.DAYS !== undefined && b.DAYS !== '' ? Number(b.DAYS) : 31,
        b.HOSTELFLOOR !== undefined && b.HOSTELFLOOR !== '' ? Number(b.HOSTELFLOOR) : -1,
        b.DELAY !== undefined && b.DELAY !== '' ? Number(b.DELAY) : 0,
        b.FNOTICE ? Number(b.FNOTICE) : 0,
        id
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });

    /* ВНИМАНИЕ: PEOPLE.DEPID -> DEP ON DELETE CASCADE, удаление отдела унесёт людей */
    const people = await db.queryOne('select count(*) as CNT from PEOPLE where DEPID = ?', [id]);
    const children = await db.queryOne('select count(*) as CNT from DEP where PARENTID = ?', [id]);
    if (Number(people.cnt) > 0) {
      return res.status(409).json({ error: `В отделе ${people.cnt} сотрудник(ов) — сначала переведите их в другой отдел` });
    }
    if (Number(children.cnt) > 0) {
      return res.status(409).json({ error: 'Есть вложенные отделы — сначала удалите или перенесите их' });
    }

    await db.query('delete from DEP where DEPID = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
