'use strict';

/*
 * Паркоместа.
 *
 * База Guardee уже содержит таблицы:
 *   GARAGE        — парковочные места (GARAGEID, NUMBER, LINE, SQUARE, DESCRIPT, STATE)
 *   PEOPLE_GARAGE — привязка места к человеку (ID, PEOPLEID, GARAGEID, REGISTR, STATUS, NOTES)
 *
 * SOSTOYANIE (GARAGE.STATE): 0 — в работе, 1 — ремонт, 2 — закрыто.
 */

const express = require('express');
const db = require('../db');

const router = express.Router();

const STATES = { 0: 'в работе', 1: 'ремонт', 2: 'закрыто' };

function paging(req) {
  const size = Math.min(Math.max(parseInt(req.query.size, 10) || 25, 1), 200);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  return { size, page, offset: (page - 1) * size };
}

async function ownersByGarage(ids) {
  const map = new Map();
  if (!ids.length) return map;
  const marks = ids.map(() => '?').join(',');
  const rows = await db.query(
    `select pg.GARAGEID, p.PEOPLEID, p.LNAME, p.FNAME, p.SNAME
       from PEOPLE_GARAGE pg
       join PEOPLE p on p.PEOPLEID = pg.PEOPLEID
      where pg.GARAGEID in (${marks})
      order by p.LNAME, p.FNAME, p.SNAME`,
    ids
  );
  for (const r of rows) {
    const k = Number(r.garageid);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push({ peopleid: Number(r.peopleid), lname: r.lname, fname: r.fname, sname: r.sname });
  }
  return map;
}

function normFields(b) {
  const number = String(b.NUMBER === undefined || b.NUMBER === null ? '' : b.NUMBER).trim();
  const line = b.LINE === undefined || b.LINE === null || b.LINE === '' ? 0 : parseInt(b.LINE, 10);
  const squareRaw = b.SQUARE === undefined || b.SQUARE === null || String(b.SQUARE).trim() === '' ? '0' : String(b.SQUARE).replace(',', '.').trim();
  const square = Number(squareRaw);
  const stateRaw = b.STATE === undefined || b.STATE === null || b.STATE === '' ? 0 : parseInt(b.STATE, 10);
  const state = [0, 1, 2].includes(stateRaw) ? stateRaw : 0;
  const descript = b.DESCRIPT === undefined || b.DESCRIPT === null ? null : (String(b.DESCRIPT).trim().slice(0, 1000) || null);
  return { number, line, square, state, descript };
}

/* --- Список паркомест --------------------------------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const { size, page, offset } = paging(req);
    const q = String(req.query.q || '').trim();
    let where = '';
    const params = [];
    if (q) {
      where = `where (cast(g.NUMBER as varchar(100)) containing ?
                or exists (select 1 from PEOPLE_GARAGE pg
                             join PEOPLE p on p.PEOPLEID = pg.PEOPLEID
                            where pg.GARAGEID = g.GARAGEID
                              and ((coalesce(p.LNAME,'') || ' ' || coalesce(p.FNAME,'') || ' ' || coalesce(p.SNAME,'')) containing ?
                                   or coalesce(p.ADDRESS,'') containing ?)))`;
      params.push(q, q, q);
    }

    const rows = await db.query(
      `select first ${size} skip ${offset}
              g.GARAGEID, g.NUMBER, g.LINE, g.SQUARE, g.DESCRIPT, g.STATE,
              (select count(*) from PEOPLE_GARAGE pg where pg.GARAGEID = g.GARAGEID) as OWNERS_CNT
         from GARAGE g
         ${where}
        order by coalesce(g.LINE, 0),
                 case when trim(g.NUMBER) similar to '[0-9]+' then cast(g.NUMBER as int) else 999999 end,
                 trim(g.NUMBER)`,
      params
    );
    const totalRow = await db.queryOne(`select count(*) as CNT from GARAGE g ${where}`, params);

    const owners = await ownersByGarage(rows.map((r) => Number(r.garageid)));
    for (const r of rows) r.owners = owners.get(Number(r.garageid)) || [];

    res.json({ rows, total: totalRow ? Number(totalRow.cnt) : 0, page, size });
  } catch (err) {
    next(err);
  }
});

/* --- Справочник (для выпадающих списков/поиска) ------------------------------ */
router.get('/lookup', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 200);
    const params = [];
    let where = '';
    if (q) {
      where = `where (cast(g.NUMBER as varchar(100)) containing ? or exists (select 1 from PEOPLE_GARAGE pg join PEOPLE p on p.PEOPLEID = pg.PEOPLEID
                where pg.GARAGEID = g.GARAGEID and (coalesce(p.LNAME,'') || ' ' || coalesce(p.FNAME,'') || ' ' || coalesce(p.SNAME,'')) containing ?))`;
      params.push(q, q);
    }
    const rows = await db.query(
      `select first ${limit} g.GARAGEID, g.NUMBER, g.LINE,
              (select count(*) from PEOPLE_GARAGE pg where pg.GARAGEID = g.GARAGEID) as OWNERS_CNT
         from GARAGE g ${where}
        order by coalesce(g.LINE, 0),
                 case when trim(g.NUMBER) similar to '[0-9]+' then cast(g.NUMBER as int) else 999999 end,
                 trim(g.NUMBER)`,
      params
    );
    const owners = await ownersByGarage(rows.map((r) => Number(r.garageid)));
    for (const r of rows) r.owners = owners.get(Number(r.garageid)) || [];
    res.json({ rows });
  } catch (err) {
    next(err);
  }
});

/* --- Одно паркоместо ---------------------------------------------------------- */
router.get('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const g = await db.queryOne(
      `select g.GARAGEID, g.NUMBER, g.LINE, g.SQUARE, g.DESCRIPT, g.STATE
         from GARAGE g where g.GARAGEID = ?`,
      [id]
    );
    if (!g) return res.status(404).json({ error: 'Паркоместо не найдено' });
    const owners = (await ownersByGarage([id])).get(id) || [];
    res.json({ garage: g, owners });
  } catch (err) {
    next(err);
  }
});

/* --- Создание ----------------------------------------------------------------- */
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const f = normFields(b);
    if (!f.number) return res.status(400).json({ error: 'Укажите номер паркоместа' });
    if (f.number.length > 11) return res.status(400).json({ error: 'Номер паркоместа — до 11 символов' });
    if (!Number.isFinite(f.line) || f.line < 0) return res.status(400).json({ error: 'Линия — целое число от 0' });
    if (!Number.isFinite(f.square) || f.square < 0) return res.status(400).json({ error: 'Площадь — число от 0' });

    const dup = await db.queryOne(
      'select GARAGEID from GARAGE where trim(NUMBER) = ? and coalesce(LINE, 0) = ?',
      [f.number, f.line]
    );
    if (dup) {
      return res.status(409).json({ error: `Паркоместо № ${f.number}${f.line ? ' (линия ' + f.line + ')' : ''} уже есть` });
    }

    const row = await db.insertReturning(
      `insert into GARAGE (NUMBER, LINE, ALARMNUM, SQUARE, DESCRIPT, STATE)
       values (?, ?, 0, ?, ?, ?) returning GARAGEID`,
      [f.number, f.line, f.square || 0, f.descript, f.state]
    );
    const garageid = row ? Number(row.garageid) : null;

    /* сразу прикрепить к человеку, если передан PEOPLEID */
    const ownerId = parseInt(b.PEOPLEID, 10) || 0;
    if (garageid && ownerId) {
      const p = await db.queryOne('select PEOPLEID from PEOPLE where PEOPLEID = ?', [ownerId]);
      if (p) {
        await db.query(
          'insert into PEOPLE_GARAGE (PEOPLEID, GARAGEID, REGISTR, STATUS, NOTES) values (?, ?, current_timestamp, 0, null)',
          [ownerId, garageid]
        );
      }
    }

    res.status(201).json({ ok: true, GARAGEID: garageid });
  } catch (err) {
    next(err);
  }
});

/* --- Изменение ---------------------------------------------------------------- */
router.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const g = await db.queryOne('select GARAGEID from GARAGE where GARAGEID = ?', [id]);
    if (!g) return res.status(404).json({ error: 'Паркоместо не найдено' });

    const f = normFields(req.body || {});
    if (!f.number) return res.status(400).json({ error: 'Укажите номер паркоместа' });
    if (f.number.length > 11) return res.status(400).json({ error: 'Номер паркоместа — до 11 символов' });
    if (!Number.isFinite(f.line) || f.line < 0) return res.status(400).json({ error: 'Линия — целое число от 0' });
    if (!Number.isFinite(f.square) || f.square < 0) return res.status(400).json({ error: 'Площадь — число от 0' });

    const dup = await db.queryOne(
      'select GARAGEID from GARAGE where trim(NUMBER) = ? and coalesce(LINE, 0) = ? and GARAGEID <> ?',
      [f.number, f.line, id]
    );
    if (dup) return res.status(409).json({ error: `Паркоместо № ${f.number}${f.line ? ' (линия ' + f.line + ')' : ''} уже есть` });

    await db.query(
      'update GARAGE set NUMBER = ?, LINE = ?, SQUARE = ?, DESCRIPT = ?, STATE = ? where GARAGEID = ?',
      [f.number, f.line, f.square || 0, f.descript, f.state, id]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* --- Удаление ----------------------------------------------------------------- */
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    await db.query('delete from GARAGE where GARAGEID = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* --- Прикрепить жильца к месту ------------------------------------------------ */
router.post('/:id/attach', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const peopleId = parseInt((req.body || {}).PEOPLEID, 10);
    if (!id || !peopleId) return res.status(400).json({ error: 'Нужны номера паркоместа и жильца' });

    const g = await db.queryOne('select GARAGEID from GARAGE where GARAGEID = ?', [id]);
    if (!g) return res.status(404).json({ error: 'Паркоместо не найдено' });
    const p = await db.queryOne('select PEOPLEID from PEOPLE where PEOPLEID = ?', [peopleId]);
    if (!p) return res.status(404).json({ error: 'Жилец не найден' });

    const ex = await db.queryOne('select ID from PEOPLE_GARAGE where PEOPLEID = ? and GARAGEID = ?', [peopleId, id]);
    if (ex) return res.status(409).json({ error: 'Это паркоместо уже прикреплено к этому жильцу' });

    await db.query(
      'insert into PEOPLE_GARAGE (PEOPLEID, GARAGEID, REGISTR, STATUS, NOTES) values (?, ?, current_timestamp, 0, null)',
      [peopleId, id]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* --- Открепить жильца от места ------------------------------------------------ */
router.delete('/:id/attach/:peopleId', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const peopleId = parseInt(req.params.peopleId, 10);
    if (!id || !peopleId) return res.status(400).json({ error: 'Некорректные ID' });
    await db.query('delete from PEOPLE_GARAGE where GARAGEID = ? and PEOPLEID = ?', [id, peopleId]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* --- Групповые операции: освободить / удалить --------------------------------- */
router.post('/bulk', async (req, res, next) => {
  try {
    const b = req.body || {};
    const action = String(b.action || '');
    const ids = [...new Set((b.ids || []).map((x) => parseInt(x, 10)).filter(Boolean))];
    const all = b.all === true || b.all === 1 || b.all === '1';

    if (action === 'release') {
      if (!all && !ids.length) return res.status(400).json({ error: 'Не выбрано ни одного паркоместа' });
      let released = 0;
      if (all) {
        const cnt = await db.queryOne('select count(*) as CNT from PEOPLE_GARAGE');
        released = cnt ? Number(cnt.cnt) : 0;
        await db.query('delete from PEOPLE_GARAGE');
      } else {
        const marks = ids.map(() => '?').join(',');
        const cnt = await db.queryOne(`select count(*) as CNT from PEOPLE_GARAGE where GARAGEID in (${marks})`, ids);
        released = cnt ? Number(cnt.cnt) : 0;
        await db.query(`delete from PEOPLE_GARAGE where GARAGEID in (${marks})`, ids);
      }
      return res.json({ ok: true, released });
    }

    if (action === 'delete') {
      if (!ids.length) return res.status(400).json({ error: 'Не выбрано ни одного паркоместа' });
      const marks = ids.map(() => '?').join(',');
      const cnt = await db.queryOne(`select count(*) as CNT from GARAGE where GARAGEID in (${marks})`, ids);
      await db.query(`delete from GARAGE where GARAGEID in (${marks})`, ids);
      return res.json({ ok: true, deleted: cnt ? Number(cnt.cnt) : 0 });
    }

    return res.status(400).json({ error: 'Неизвестное действие' });
  } catch (err) {
    next(err);
  }
});

/* --- Передать паркоместо от одного жильца другому ----------------------------- */
router.post('/:id/transfer', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body || {};
    const fromId = parseInt(b.FROM_PEOPLEID, 10) || 0;
    const toId = parseInt(b.TO_PEOPLEID, 10) || 0;
    if (!id || !toId) return res.status(400).json({ error: 'Укажите паркоместо и нового жильца' });
    if (fromId && fromId === toId) return res.status(400).json({ error: 'Это тот же жилец' });

    const g = await db.queryOne('select GARAGEID from GARAGE where GARAGEID = ?', [id]);
    if (!g) return res.status(404).json({ error: 'Паркоместо не найдено' });
    const to = await db.queryOne('select PEOPLEID from PEOPLE where PEOPLEID = ?', [toId]);
    if (!to) return res.status(404).json({ error: 'Новый жилец не найден' });

    if (fromId) {
      const link = await db.queryOne('select ID from PEOPLE_GARAGE where PEOPLEID = ? and GARAGEID = ?', [fromId, id]);
      if (!link) return res.status(404).json({ error: 'Паркоместо не прикреплено к этому жильцу' });
    }

    const already = await db.queryOne('select ID from PEOPLE_GARAGE where PEOPLEID = ? and GARAGEID = ?', [toId, id]);

    await db.transaction(async (tx) => {
      if (fromId) {
        await tx.query('delete from PEOPLE_GARAGE where PEOPLEID = ? and GARAGEID = ?', [fromId, id]);
      }
      if (!already) {
        await tx.query(
          'insert into PEOPLE_GARAGE (PEOPLEID, GARAGEID, REGISTR, STATUS, NOTES) values (?, ?, current_timestamp, 0, null)',
          [toId, id]
        );
      }
    });

    res.json({ ok: true, already: !!already });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
