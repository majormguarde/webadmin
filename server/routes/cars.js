'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

const SORTS = {
  carid: 'c.CARID',
  statenum: 'c.STATENUM',
  brand: 'b.BRAND',
  model: 'm.MODEL'
};

function whereClause(q) {
  if (!q) return { sql: '', params: [] };
  return {
    sql: ` where (coalesce(c.STATENUM,'') containing ?
             or coalesce(m.MODEL,'') containing ?
             or coalesce(b.BRAND,'') containing ?
             or exists (select 1 from PEOPLE_CARS pc
                        join PEOPLE p on p.PEOPLEID = pc.PEOPLEID
                        where pc.CARID = c.CARID
                          and (coalesce(p.LNAME,'') || ' ' || coalesce(p.FNAME,'') || ' ' || coalesce(p.SNAME,'')) containing ?))`,
    params: [q, q, q, q]
  };
}

/* --- Список машин ------------------------------------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const size = Math.min(Math.max(parseInt(req.query.size, 10) || 25, 1), 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * size;
    const sortKey = SORTS[req.query.sort] || SORTS.carid;
    const dir = String(req.query.dir).toLowerCase() === 'asc' ? 'asc' : 'desc';
    const { sql: where, params } = whereClause(String(req.query.q || '').trim());

    const rows = await db.query(
      `select first ${size} skip ${offset}
              c.CARID, c.STATENUM, c.MODELID, c.COLORID,
              m.MODEL, b.BRAND, b.BRANDID,
              (select count(*) from PEOPLE_CARS pc where pc.CARID = c.CARID) as OWNERS_CNT,
              (select first 1 p.PEOPLEID from PEOPLE_CARS pc join PEOPLE p on p.PEOPLEID = pc.PEOPLEID
                where pc.CARID = c.CARID order by p.PEOPLEID) as OWNER_ID,
              (select first 1 p.LNAME from PEOPLE_CARS pc join PEOPLE p on p.PEOPLEID = pc.PEOPLEID
                where pc.CARID = c.CARID order by p.PEOPLEID) as OWNER_LNAME,
              (select first 1 p.FNAME from PEOPLE_CARS pc join PEOPLE p on p.PEOPLEID = pc.PEOPLEID
                where pc.CARID = c.CARID order by p.PEOPLEID) as OWNER_FNAME,
              (select first 1 p.SNAME from PEOPLE_CARS pc join PEOPLE p on p.PEOPLEID = pc.PEOPLEID
                where pc.CARID = c.CARID order by p.PEOPLEID) as OWNER_SNAME
       from CARS c
       left join MODELS m on m.MODELID = c.MODELID
       left join BRANDS b on b.BRANDID = m.BRANDID
       ${where}
       order by ${sortKey} ${dir}`,
      params
    );

    const totalRow = await db.queryOne(
      `select count(*) as CNT from CARS c
       left join MODELS m on m.MODELID = c.MODELID
       left join BRANDS b on b.BRANDID = m.BRANDID
       ${where}`,
      params
    );

    res.json({ rows, total: totalRow ? Number(totalRow.cnt) : 0, page, size });
  } catch (err) {
    next(err);
  }
});

/* --- Склейка выбранных машин вручную ------------------------------------------ */
/*
 * POST /api/cars/merge
 * { keepId: 12, ids: [12, 34, 56] }
 * Все владельцы (PEOPLE_CARS) переезжают на keepId, пустые поля выжившей
 * заполняются из остальных, сами записи удаляются.
 */
router.post('/merge', async (req, res, next) => {
  try {
    const keepId = parseInt(req.body && req.body.keepId, 10);
    const ids = [...new Set(((req.body && req.body.ids) || []).map((x) => parseInt(x, 10)).filter(Boolean))];

    if (!keepId || !ids.includes(keepId)) {
      return res.status(400).json({ error: 'Выберите машину, к которой приклеиваем остальные' });
    }
    if (ids.length < 2) return res.status(400).json({ error: 'Нужно выбрать хотя бы две машины' });

    const ph = ids.map(() => '?').join(', ');
    const found = await db.query(`select CARID from CARS where CARID in (${ph})`, ids);
    if (found.length !== ids.length) {
      return res.status(404).json({ error: 'Часть машин уже удалена — обновите список' });
    }

    const dups = ids.filter((id) => id !== keepId);
    const dph = dups.map(() => '?').join(', ');

    await db.transaction(async (tx) => {
      /* владельцы: уникален (PEOPLEID, CARID) */
      await tx.query(
        `insert into PEOPLE_CARS (PEOPLEID, CARID)
         select distinct pc.PEOPLEID, ? from PEOPLE_CARS pc
         where pc.CARID in (${dph})
           and not exists (select 1 from PEOPLE_CARS x where x.PEOPLEID = pc.PEOPLEID and x.CARID = ?)`,
        [keepId, ...dups, keepId]
      );
      await tx.query(`delete from PEOPLE_CARS where CARID in (${dph})`, dups);

      /* пустые поля выжившей — из дублей */
      for (const field of ['MODELID', 'COLORID']) {
        await tx.query(
          `update CARS c
           set ${field} = (select first 1 d.${field} from CARS d where d.CARID in (${dph}) and d.${field} is not null)
           where c.CARID = ? and c.${field} is null
             and exists (select 1 from CARS d where d.CARID in (${dph}) and d.${field} is not null)`,
          [...dups, keepId, ...dups]
        );
      }
      await tx.query(
        `update CARS c
         set STATENUM = (select first 1 d.STATENUM from CARS d where d.CARID in (${dph}) and coalesce(trim(d.STATENUM), '') <> '')
         where c.CARID = ? and coalesce(trim(c.STATENUM), '') = ''
           and exists (select 1 from CARS d where d.CARID in (${dph}) and coalesce(trim(d.STATENUM), '') <> '')`,
        [...dups, keepId, ...dups]
      );

      await tx.query(`delete from CARS where CARID in (${dph})`, dups);
    });

    const owners = await db.queryOne('select count(*) as CNT from PEOPLE_CARS where CARID = ?', [keepId]);
    res.json({ ok: true, keepId, removed: dups.length, owners: Number(owners.cnt) });
  } catch (err) {
    next(err);
  }
});

/* --- Одна машина -------------------------------------------------------------- */
router.get('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });

    const car = await db.queryOne(
      `select c.CARID, c.STATENUM, c.MODELID, c.COLORID, m.MODEL, b.BRAND, b.BRANDID
       from CARS c
       left join MODELS m on m.MODELID = c.MODELID
       left join BRANDS b on b.BRANDID = m.BRANDID
       where c.CARID = ?`,
      [id]
    );
    if (!car) return res.status(404).json({ error: 'Машина не найдена' });

    const owners = await db.query(
      `select p.PEOPLEID, p.LNAME, p.FNAME, p.SNAME, pc.PLACE, pc.NOTES
       from PEOPLE_CARS pc join PEOPLE p on p.PEOPLEID = pc.PEOPLEID
       where pc.CARID = ? order by p.LNAME`,
      [id]
    );

    res.json({ car, owners });
  } catch (err) {
    next(err);
  }
});

/* --- Создание ------------------------------------------------------------------ */
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const statenum = String(b.STATENUM || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!statenum) return res.status(400).json({ error: 'Укажите госномер' });

    const row = await db.insertReturning(
      `insert into CARS (STATENUM, MODELID) values (?, ?) returning CARID`,
      [statenum, b.MODELID ? Number(b.MODELID) : null]
    );
    const carid = row ? row.carid : null;

    if (carid && b.OWNER_PEOPLEID) {
      await db.query(
        `insert into PEOPLE_CARS (PEOPLEID, CARID) values (?, ?)`,
        [Number(b.OWNER_PEOPLEID), carid]
      );
    }
    res.status(201).json({ CARID: carid });
  } catch (err) {
    next(err);
  }
});

/* --- Изменение ----------------------------------------------------------------- */
router.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};
    const statenum = String(b.STATENUM || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!statenum) return res.status(400).json({ error: 'Укажите госномер' });

    const exists = await db.queryOne('select CARID from CARS where CARID = ?', [id]);
    if (!exists) return res.status(404).json({ error: 'Машина не найдена' });

    await db.query('update CARS set STATENUM = ?, MODELID = ? where CARID = ?', [
      statenum,
      b.MODELID ? Number(b.MODELID) : null,
      id
    ]);

    /* владелец: в интерфейсе одна текущая связка, меняем её */
    const owner = b.OWNER_PEOPLEID ? Number(b.OWNER_PEOPLEID) : null;
    const current = await db.queryOne(
      'select first 1 PEOPLEID from PEOPLE_CARS where CARID = ? order by ID',
      [id]
    );
    const currentOwner = current ? Number(current.peopleid) : null;
    if (currentOwner !== owner) {
      await db.query('delete from PEOPLE_CARS where CARID = ?', [id]);
      if (owner) {
        await db.query('insert into PEOPLE_CARS (PEOPLEID, CARID) values (?, ?)', [owner, id]);
      }
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* --- Удаление ------------------------------------------------------------------- */
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    await db.query('delete from CARS where CARID = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* --- Привязка / отвязка владельца ----------------------------------------------- */
router.post('/:id/owners', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const peopleid = Number((req.body || {}).PEOPLEID);
    if (!id || !peopleid) return res.status(400).json({ error: 'Некорректные параметры' });
    await db.query(
      `update or insert into PEOPLE_CARS (PEOPLEID, CARID) values (?, ?) matching (PEOPLEID, CARID)`,
      [peopleid, id]
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/owners/:peopleid', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const peopleid = parseInt(req.params.peopleid, 10);
    if (!id || !peopleid) return res.status(400).json({ error: 'Некорректные параметры' });
    await db.query('delete from PEOPLE_CARS where CARID = ? and PEOPLEID = ?', [id, peopleid]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
