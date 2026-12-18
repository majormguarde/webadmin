'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

const TYPES = [0, 1, 2];

/* --- Список профилей ---------------------------------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const rows = await db.query(
      `select pr.PROFILEID, pr.NAME, pr.PROF_TYPE,
              (select count(*) from CARDS c where c.PROFILEID = pr.PROFILEID) as CARDS_CNT,
              (select count(*) from PEOPLE pe where pe.PROFILEID = pr.PROFILEID) as PEOPLE_CNT,
              (select count(*) from DEP d where d.PROFID = pr.PROFILEID) as DEPS_CNT,
              (select count(*) from MASK m where m.PROFILEID = pr.PROFILEID) as MASKS_CNT,
              (select count(distinct s.ZONEID) from MASK m join SCHED s on s.SCHEDID = m.SCHEDID
                where m.PROFILEID = pr.PROFILEID) as ZONES_CNT
       from PROFILE pr
       order by pr.NAME`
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
    const row = await db.queryOne('select PROFILEID, NAME, PROF_TYPE from PROFILE where PROFILEID = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Профиль не найден' });

    /* Профиль — это набор временных зон контроллеров: маска -> расписание -> зона */
    const zones = await db.query(
      `select m.MASKID, m.SCHEDID, s.READERID, s.ZONEID, s.SCHNUM,
              z.ZNAME, z.DAYS,
              rd.NAME as READER_NAME,
              c.NAME as CONTR_NAME, cv.CVTNUM as CONV_NUM
       from MASK m
       join SCHED s on s.SCHEDID = m.SCHEDID
       left join ZONE z on z.ZONEID = s.ZONEID
       left join READER rd on rd.READERID = s.READERID
       left join CONTR c on c.CONTRID = rd.CONTRID
       left join CONV cv on cv.CONVID = c.CONVID
       where m.PROFILEID = ?
       order by c.NAME, rd.NAME, s.SCHNUM`,
      [id]
    );
    res.json({ profile: row, zones });
  } catch (err) {
    next(err);
  }
});

/* --- Временные зоны профиля --------------------------------------------------- */
/* Доступные зоны: расписания считывателей (контроллер + зона), которых ещё нет в профиле */
router.get('/:id/zones/available', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });

    const rows = await db.query(
      `select min(s.SCHEDID) as SCHEDID, s.READERID, s.ZONEID,
              z.ZNAME, z.DAYS,
              rd.NAME as READER_NAME,
              c.NAME as CONTR_NAME, cv.CVTNUM as CONV_NUM
       from SCHED s
       left join ZONE z on z.ZONEID = s.ZONEID
       left join READER rd on rd.READERID = s.READERID
       left join CONTR c on c.CONTRID = rd.CONTRID
       left join CONV cv on cv.CONVID = c.CONVID
       where not exists (
               select 1 from MASK m
               join SCHED s2 on s2.SCHEDID = m.SCHEDID
               where m.PROFILEID = ? and s2.READERID = s.READERID and s2.ZONEID = s.ZONEID)
       group by s.READERID, s.ZONEID, z.ZNAME, z.DAYS, rd.NAME, c.NAME, cv.CVTNUM
       order by c.NAME, rd.NAME`,
      [id]
    );
    res.json({ rows, total: rows.length });
  } catch (err) {
    next(err);
  }
});

/* Добавить зону в профиль */
router.post('/:id/zones', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const schedId = parseInt(req.body && req.body.SCHEDID, 10);
    if (!id || !schedId) return res.status(400).json({ error: 'Выберите зону' });

    const profile = await db.queryOne('select PROFILEID from PROFILE where PROFILEID = ?', [id]);
    if (!profile) return res.status(404).json({ error: 'Профиль не найден' });
    const sched = await db.queryOne('select SCHEDID from SCHED where SCHEDID = ?', [schedId]);
    if (!sched) return res.status(404).json({ error: 'Зона не найдена' });

    const exists = await db.queryOne('select MASKID from MASK where PROFILEID = ? and SCHEDID = ?', [id, schedId]);
    if (exists) return res.status(409).json({ error: 'Эта зона уже добавлена в профиль' });

    await db.query('insert into MASK (PROFILEID, SCHEDID) values (?, ?)', [id, schedId]);
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* Убрать зону из профиля */
router.delete('/:id/zones/:maskid', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const maskId = parseInt(req.params.maskid, 10);
    if (!id || !maskId) return res.status(400).json({ error: 'Некорректный ID' });

    const row = await db.queryOne('select MASKID from MASK where MASKID = ? and PROFILEID = ?', [maskId, id]);
    if (!row) return res.status(404).json({ error: 'Зона не найдена в профиле' });

    await db.query('delete from MASK where MASKID = ?', [maskId]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!String(b.NAME || '').trim()) return res.status(400).json({ error: 'Укажите название профиля' });
    const type = TYPES.includes(Number(b.PROF_TYPE)) ? Number(b.PROF_TYPE) : 0;

    const row = await db.insertReturning(
      'insert into PROFILE (NAME, PROF_TYPE) values (?, ?) returning PROFILEID',
      [String(b.NAME).trim(), type]
    );
    res.status(201).json({ PROFILEID: row ? row.profileid : null });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};
    if (!String(b.NAME || '').trim()) return res.status(400).json({ error: 'Укажите название профиля' });

    const exists = await db.queryOne('select PROFILEID from PROFILE where PROFILEID = ?', [id]);
    if (!exists) return res.status(404).json({ error: 'Профиль не найден' });

    const type = TYPES.includes(Number(b.PROF_TYPE)) ? Number(b.PROF_TYPE) : 0;
    await db.query('update PROFILE set NAME = ?, PROF_TYPE = ? where PROFILEID = ?', [String(b.NAME).trim(), type, id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });

    /* у CARDS это SET NULL (права на картах обнулятся), у PEOPLE внешнего ключа нет вовсе */
    const cards = await db.queryOne('select count(*) as CNT from CARDS where PROFILEID = ?', [id]);
    const people = await db.queryOne('select count(*) as CNT from PEOPLE where PROFILEID = ?', [id]);
    const deps = await db.queryOne('select count(*) as CNT from DEP where PROFID = ?', [id]);

    if (Number(cards.cnt) > 0 || Number(people.cnt) > 0 || Number(deps.cnt) > 0) {
      return res.status(409).json({
        error: `Профиль используется: карт ${cards.cnt}, людей ${people.cnt}, отделов ${deps.cnt} — удаление запрещено`
      });
    }

    await db.query('delete from PROFILE where PROFILEID = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
