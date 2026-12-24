'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

/* 8XXXXXXXXXX и XXXXXXXXXX (10 цифр) → 7XXXXXXXXXX */
function normPhone(v) {
  let d = String(v || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
  else if (d.length === 10) d = '7' + d;
  return d;
}

const SORTS = {
  lname: 'p.LNAME',
  peopleid: 'p.PEOPLEID',
  dep: 'd.NAME',
  profile: 'pr.NAME',
  address: 'coalesce(trim(p.ADDRESS), \'\')'
};

function paging(req) {
  const size = Math.min(Math.max(parseInt(req.query.size, 10) || 25, 1), 200);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  return { size, page, offset: (page - 1) * size };
}

/* условие поиска; field: all | fio | card | phone | address */
function searchClause(q, field) {
  if (!q) return { sql: '', params: [] };
  const fio = `(coalesce(p.LNAME,'') || ' ' || coalesce(p.FNAME,'') || ' ' || coalesce(p.SNAME,'') containing ?)`;
  const card = `exists (select 1 from CARDS cc where cc.PEOPLEID = p.PEOPLEID and cast(coalesce(cc.CARDNUM,0) as varchar(20)) containing ?)`;
  const phone = `exists (select 1 from PEOPLE_PHONES ph where ph.PEOPLEID = p.PEOPLEID and coalesce(ph.PHONE,'') containing ?)`;
  const address = `coalesce(p.ADDRESS,'') containing ?`;
  const panel = `exists (select 1 from CARDS cp where cp.PEOPLEID = p.PEOPLEID and coalesce(cp.COMMENTS,'') containing ?)`;

  switch (field) {
    case 'fio': return { sql: fio, params: [q] };
    case 'card': return { sql: card, params: [q] };
    case 'phone': return { sql: phone, params: [q] };
    case 'address': return { sql: address, params: [q] };
    case 'panel': return { sql: panel, params: [q] };
    default: return { sql: `(${fio} or ${card} or ${phone} or ${address} or ${panel})`, params: [q, q, q, q, q] };
  }
}

function whereClause(q, depId, pointId, field) {
  const conds = [];
  const params = [];
  if (depId) {
    conds.push('p.DEPID = ?');
    params.push(depId);
  }
  if (pointId) {
    /* у человека есть активная карта, чей профиль открывает эту точку */
    conds.push(`exists (
      select 1 from CARDS pc
        join MASK pm on pm.PROFILEID = pc.PROFILEID
        join SCHED ps on ps.SCHEDID = pm.SCHEDID
        join READER pr2 on pr2.READERID = ps.READERID
      where pc.PEOPLEID = p.PEOPLEID and pr2.CONTRID = ? and pc.ACTIVED = 1)`);
    params.push(pointId);
  }
  const search = searchClause(q, field);
  if (search.sql) {
    conds.push(search.sql);
    params.push(...search.params);
  }
  return { sql: conds.length ? ' where ' + conds.join(' and ') : '', params };
}

/* --- Счётчики для фильтров: сколько записей даст каждый пункт ----------------- */
router.get('/filter-counts', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const field = String(req.query.field || 'all');
    const depId = parseInt(req.query.dep, 10) || 0;
    const pointId = parseInt(req.query.point, 10) || 0;

    /* Считаем ПРОПУСКА (активные карты), а не жильцов. */

    /* Отделы: если выбрана точка — считаем пропуска через неё, иначе все пропуска отдела */
    const depWhere = whereClause(q, 0, 0, field);
    const depJoinPoint = pointId
      ? `join MASK m on m.PROFILEID = c.PROFILEID
         join SCHED s on s.SCHEDID = m.SCHEDID
         join READER r on r.READERID = s.READERID and r.CONTRID = ${pointId}`
      : '';
    const depSql = `from PEOPLE p
         join CARDS c on c.PEOPLEID = p.PEOPLEID and c.ACTIVED = 1
         ${depJoinPoint}${depWhere.sql}`;

    const depsAllRow = await db.queryOne(
      `select count(distinct c.CARDSID) as CNT ${depSql}`,
      depWhere.params
    );

    /* «Все точки прохода» — пропуска людей выбранного отдела */
    const ptAll = whereClause(q, depId, 0, field);
    const pointsAllRow = await db.queryOne(
      `select count(distinct c.CARDSID) as CNT
         from PEOPLE p join CARDS c on c.PEOPLEID = p.PEOPLEID and c.ACTIVED = 1${ptAll.sql}`,
      ptAll.params
    );

    /* по отделам — пропуска (с учётом выбранной точки) */
    const deps = await db.query(
      `select p.DEPID as ID, count(distinct c.CARDSID) as CNT ${depSql} group by p.DEPID`,
      depWhere.params
    );

    /* по точкам — пропуска, чей профиль открывает точку (с учётом отдела) */
    const points = await db.query(
      `select r.CONTRID as ID, count(distinct c.CARDSID) as CNT
         from PEOPLE p
         join CARDS c on c.PEOPLEID = p.PEOPLEID and c.ACTIVED = 1
         join MASK m on m.PROFILEID = c.PROFILEID
         join SCHED s on s.SCHEDID = m.SCHEDID
         join READER r on r.READERID = s.READERID
         ${ptAll.sql}
        group by r.CONTRID`,
      ptAll.params
    );

    res.json({
      depsTotal: depsAllRow ? Number(depsAllRow.cnt) : 0,
      pointsTotal: pointsAllRow ? Number(pointsAllRow.cnt) : 0,
      deps: deps.map((d) => ({ id: d.id === null ? null : Number(d.id), cnt: Number(d.cnt) })),
      points: points.map((x) => ({ id: Number(x.id), cnt: Number(x.cnt) }))
    });
  } catch (err) {
    next(err);
  }
});

/* --- Список ----------------------------------------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const { size, page, offset } = paging(req);
    const sortName = String(req.query.sort || 'lname');
    const sortKey = SORTS[sortName] || SORTS.lname;
    const dir = String(req.query.dir).toLowerCase() === 'desc' ? 'desc' : 'asc';

    /* по адресу — с добором по человеку; пустые адреса в конце */
    let orderBy;
    if (sortName === 'address') {
      orderBy = `case when coalesce(trim(p.ADDRESS), '') = '' then 1 else 0 end asc, coalesce(trim(p.ADDRESS), '') ${dir}, p.LNAME ${dir}, p.FNAME ${dir}, p.SNAME ${dir}`;
    } else if (sortName === 'lname') {
      orderBy = `${sortKey} ${dir}, p.FNAME ${dir}, p.SNAME ${dir}, p.PEOPLEID asc`;
    } else {
      orderBy = `${sortKey} ${dir}, p.LNAME asc, p.FNAME asc, p.SNAME asc`;
    }
    const pointId = parseInt(req.query.point, 10) || 0;
    const field = String(req.query.field || 'all');
    const { sql: where, params } = whereClause(String(req.query.q || '').trim(), parseInt(req.query.dep, 10) || 0, pointId, field);

    const pointCardsSql = pointId
      ? `(select count(*) from CARDS c
             join MASK m2 on m2.PROFILEID = c.PROFILEID
             join SCHED s2 on s2.SCHEDID = m2.SCHEDID
             join READER r2 on r2.READERID = s2.READERID
            where c.PEOPLEID = p.PEOPLEID and c.ACTIVED = 1 and r2.CONTRID = ${pointId}) as POINT_CARDS_CNT`
      : '0 as POINT_CARDS_CNT';

    const rows = await db.query(
      `select first ${size} skip ${offset}
              p.PEOPLEID, p.LNAME, p.FNAME, p.SNAME, p.DEPID, p.PROFILEID,
              p.POST, p.EMAIL, p.TABNUM, p.FLAGS, p.ADDRESS,
              d.NAME as DEP_NAME, pr.NAME as PROFILE_NAME,
              ${pointCardsSql},
              (select count(*) from CARDS c where c.PEOPLEID = p.PEOPLEID) as CARDS_CNT,
              (select count(*) from PEOPLE_CARS pc where pc.PEOPLEID = p.PEOPLEID) as CARS_CNT,
              (select count(*) from PEOPLE_PHONES ph where ph.PEOPLEID = p.PEOPLEID) as PHONES_CNT,
              (select count(*) from PEOPLE_GARAGE pg where pg.PEOPLEID = p.PEOPLEID) as PARKING_CNT,
              (select first 1 ph.PHONE from PEOPLE_PHONES ph
                where ph.PEOPLEID = p.PEOPLEID
                order by ph.IS_PRIMARY desc, ph.ID) as PHONE_MAIN
       from PEOPLE p
       left join DEP d on d.DEPID = p.DEPID
       left join PROFILE pr on pr.PROFILEID = p.PROFILEID
       ${where}
       order by ${orderBy}`,
      params
    );

    /* все телефоны жильцов страницы: phones = [{ phone, type, primary }] */
    if (rows.length) {
      const ids = rows.map((r) => Number(r.peopleid));
      const marks = ids.map(() => '?').join(',');
      const ph = await db.query(
        `select PEOPLEID, PHONE, PHONE_TYPE, IS_PRIMARY from PEOPLE_PHONES
          where PEOPLEID in (${marks})
          order by IS_PRIMARY desc, ID`,
        ids
      );
      const byPerson = new Map();
      for (const x of ph) {
        const key = Number(x.peopleid);
        if (!byPerson.has(key)) byPerson.set(key, []);
        byPerson.get(key).push({
          phone: x.phone,
          type: x.phone_type === null ? 0 : Number(x.phone_type),
          primary: Number(x.is_primary) === 1
        });
      }
      for (const r of rows) r.phones = byPerson.get(Number(r.peopleid)) || [];
    } else {
      for (const r of rows) r.phones = [];
    }

    const totalRow = await db.queryOne(
      `select count(*) as CNT from PEOPLE p
       left join DEP d on d.DEPID = p.DEPID
       left join PROFILE pr on pr.PROFILEID = p.PROFILEID
       ${where}`,
      params
    );

    res.json({ rows, total: totalRow ? Number(totalRow.cnt) : 0, page, size });
  } catch (err) {
    next(err);
  }
});

/* --- Склейка выбранных вручную ----------------------------------------------- */
/*
 * POST /api/people/merge
 * { keepId: 123, ids: [123, 456, 789] }
 * Все карты, телефоны и машины переезжают на keepId, пустые поля выжившего
 * заполняются из остальных, сами записи удаляются.
 */
router.post('/merge', async (req, res, next) => {
  try {
    const keepId = parseInt(req.body && req.body.keepId, 10);
    const ids = [...new Set(((req.body && req.body.ids) || []).map((x) => parseInt(x, 10)).filter(Boolean))];

    if (!keepId || !ids.includes(keepId)) {
      return res.status(400).json({ error: 'Выберите запись, к которой приклеиваем остальные' });
    }
    if (ids.length < 2) return res.status(400).json({ error: 'Нужно выбрать хотя бы две записи' });

    const ph = ids.map(() => '?').join(', ');
    const found = await db.query(`select PEOPLEID from PEOPLE where PEOPLEID in (${ph})`, ids);
    if (found.length !== ids.length) {
      return res.status(404).json({ error: 'Часть записей уже удалена — обновите список' });
    }

    const dups = ids.filter((id) => id !== keepId);
    const dph = dups.map(() => '?').join(', ');
    const cardsBefore = await db.queryOne(`select count(*) as CNT from CARDS where PEOPLEID in (${dph})`, dups);

    await db.transaction(async (tx) => {
      /* карты */
      await tx.query(`update CARDS set PEOPLEID = ? where PEOPLEID in (${dph})`, [keepId, ...dups]);

      /* машины: уникален (PEOPLEID, CARID) */
      await tx.query(
        `insert into PEOPLE_CARS (PEOPLEID, CARID)
         select distinct ?, pc.CARID from PEOPLE_CARS pc
         where pc.PEOPLEID in (${dph})
           and not exists (select 1 from PEOPLE_CARS x where x.PEOPLEID = ? and x.CARID = pc.CARID)`,
        [keepId, ...dups, keepId]
      );
      await tx.query(`delete from PEOPLE_CARS where PEOPLEID in (${dph})`, dups);

      /* телефоны: уникален (PEOPLEID, PHONE_NORM), поэтому сначала убираем конфликты —
         и с телефонами оставляемой записи, и между самими склеиваемыми записями */
      await tx.query(
        `delete from PEOPLE_PHONES
          where PEOPLEID in (${dph})
            and PHONE_NORM in (select PHONE_NORM from PEOPLE_PHONES where PEOPLEID = ?)`,
        [...dups, keepId]
      );
      await tx.query(
        `delete from PEOPLE_PHONES
          where PEOPLEID in (${dph})
            and ID not in (select min(ID) from PEOPLE_PHONES
                            where PEOPLEID in (${dph}) group by PHONE_NORM)`,
        [...dups, ...dups]
      );
      await tx.query(`update PEOPLE_PHONES set PEOPLEID = ? where PEOPLEID in (${dph})`, [keepId, ...dups]);
      /* основной телефон должен остаться один */
      await tx.query(
        `update PEOPLE_PHONES set IS_PRIMARY = 0
          where PEOPLEID = ? and IS_PRIMARY = 1
            and ID not in (select min(ID) from PEOPLE_PHONES where PEOPLEID = ? and IS_PRIMARY = 1)`,
        [keepId, keepId]
      );
      /* паркоместа: уникален (PEOPLEID, GARAGEID) — убираем конфликты до переноса */
      await tx.query(
        `delete from PEOPLE_GARAGE
          where PEOPLEID in (${dph})
            and GARAGEID in (select GARAGEID from PEOPLE_GARAGE where PEOPLEID = ?)`,
        [...dups, keepId]
      );
      await tx.query(
        `delete from PEOPLE_GARAGE
          where PEOPLEID in (${dph})
            and ID not in (select min(ID) from PEOPLE_GARAGE
                            where PEOPLEID in (${dph}) group by GARAGEID)`,
        [...dups, ...dups]
      );
      await tx.query(`update PEOPLE_GARAGE set PEOPLEID = ? where PEOPLEID in (${dph})`, [keepId, ...dups]);

      /* задвоения связей */
      await tx.query('delete from PEOPLE_PHONES where ID not in (select min(ID) from PEOPLE_PHONES group by PEOPLEID, PHONE_NORM)');
      await tx.query('delete from PEOPLE_CARS where ID not in (select min(ID) from PEOPLE_CARS group by PEOPLEID, CARID)');
      await tx.query('delete from PEOPLE_GARAGE where ID not in (select min(ID) from PEOPLE_GARAGE group by PEOPLEID, GARAGEID)');

      /* пустые поля выжившего — из дублей */
      const fills = [
        ['FNAME', false], ['SNAME', false], ['EMAIL', false], ['PASSPORT', false],
        ['TABNUM', false], ['POST', false], ['GARAGE', false], ['DEPID', true], ['PROFILEID', true]
      ];
      for (const [field, isId] of fills) {
        const empty = isId ? `p.${field} is null` : `coalesce(trim(p.${field}), '') = ''`;
        const hasValue = isId ? `d.${field} is not null` : `coalesce(trim(d.${field}), '') <> ''`;
        await tx.query(
          `update PEOPLE p
           set ${field} = (select first 1 d.${field} from PEOPLE d where d.PEOPLEID in (${dph}) and ${hasValue})
           where p.PEOPLEID = ? and ${empty}
             and exists (select 1 from PEOPLE d where d.PEOPLEID in (${dph}) and ${hasValue})`,
          [...dups, keepId, ...dups]
        );
      }

      /* адрес — самый полный из группы */
      await tx.query(
        `update PEOPLE p
         set ADDRESS = (select first 1 d.ADDRESS from PEOPLE d where d.PEOPLEID in (${dph})
                        and coalesce(trim(d.ADDRESS), '') <> '' order by char_length(d.ADDRESS) desc)
         where p.PEOPLEID = ?
           and exists (select 1 from PEOPLE d where d.PEOPLEID in (${dph})
                       and coalesce(trim(d.ADDRESS), '') <> ''
                       and char_length(coalesce(d.ADDRESS, '')) > char_length(coalesce(p.ADDRESS, '')))`,
        [...dups, keepId, ...dups]
      );

      await tx.query(`delete from PEOPLE where PEOPLEID in (${dph})`, dups);
    });

    const phones = await db.queryOne('select count(*) as CNT from PEOPLE_PHONES where PEOPLEID = ?', [keepId]);
    const cars = await db.queryOne('select count(*) as CNT from PEOPLE_CARS where PEOPLEID = ?', [keepId]);

    res.json({
      ok: true,
      keepId,
      removed: dups.length,
      cards: Number(cardsBefore.cnt),
      phones: Number(phones.cnt),
      cars: Number(cars.cnt)
    });
  } catch (err) {
    next(err);
  }
});

/* --- Один человек ------------------------------------------------------------ */
/* --- Справочник улиц и домов для формы адреса -------------------------------- */
router.get('/refs/address', async (req, res, next) => {
  try {
    const streets = await db.query('select ID, NAME from STREET order by NAME');
    const houses = await db.query('select ID, STREET_ID, HOUSE_NUM, BUILDING from HOUSE order by HOUSE_NUM, BUILDING');

    const byStreet = new Map();
    for (const h of houses) {
      const key = Number(h.street_id);
      if (!byStreet.has(key)) byStreet.set(key, []);
      byStreet.get(key).push({
        id: Number(h.id),
        num: Number(h.house_num),
        building: Number(h.building) || 0,
        label: String(h.house_num) + (Number(h.building) > 0 ? ' к' + h.building : '')
      });
    }

    res.json({
      streets: streets.map((s) => ({
        id: Number(s.id),
        name: s.name,
        houses: byStreet.get(Number(s.id)) || []
      }))
    });
  } catch (err) {
    next(err);
  }
});
router.get('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });

    const person = await db.queryOne(
      `select p.PEOPLEID, p.LNAME, p.FNAME, p.SNAME, p.DEPID, p.PROFILEID,
              p.POST, p.BIRTHDAY, p.ADDRESS, p.PHONE, p.MOBILE, p.PASSPORT, p.REGISTR,
              p.RESUME, p.FLAGS, p.TABNUM, p.EMAIL
       from PEOPLE p where p.PEOPLEID = ?`,
      [id]
    );
    if (!person) return res.status(404).json({ error: 'Человек не найден' });

    const counts = {
      cards: Number((await db.queryOne('select count(*) as CNT from CARDS where PEOPLEID = ?', [id])).cnt),
      cars: Number((await db.queryOne('select count(*) as CNT from PEOPLE_CARS where PEOPLEID = ?', [id])).cnt),
      phones: Number((await db.queryOne('select count(*) as CNT from PEOPLE_PHONES where PEOPLEID = ?', [id])).cnt),
      parking: Number((await db.queryOne('select count(*) as CNT from PEOPLE_GARAGE where PEOPLEID = ?', [id])).cnt)
    };

    res.json({ person, counts });
  } catch (err) {
    next(err);
  }
});

/* --- Паркоместа человека ------------------------------------------------------ */
router.get('/:id/parking', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const { size, page, offset } = subPaging(req);
    const rows = await db.query(
      `select first ${size} skip ${offset}
              g.GARAGEID, g.NUMBER, g.LINE, g.SQUARE, g.DESCRIPT, g.STATE,
              pg.REGISTR, pg.STATUS, pg.NOTES
         from PEOPLE_GARAGE pg
         join GARAGE g on g.GARAGEID = pg.GARAGEID
        where pg.PEOPLEID = ?
        order by coalesce(g.LINE, 0),
                 case when trim(g.NUMBER) similar to '[0-9]+' then cast(g.NUMBER as int) else 999999 end,
                 trim(g.NUMBER)`,
      [id]
    );
    const totalRow = await db.queryOne('select count(*) as CNT from PEOPLE_GARAGE where PEOPLEID = ?', [id]);
    res.json({ rows, total: totalRow ? Number(totalRow.cnt) : 0, page, size });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/parking', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const garageId = parseInt((req.body || {}).GARAGEID, 10);
    if (!id || !garageId) return res.status(400).json({ error: 'Нужны номера жильца и паркоместа' });
    const p = await db.queryOne('select PEOPLEID from PEOPLE where PEOPLEID = ?', [id]);
    if (!p) return res.status(404).json({ error: 'Жилец не найден' });
    const g = await db.queryOne('select GARAGEID from GARAGE where GARAGEID = ?', [garageId]);
    if (!g) return res.status(404).json({ error: 'Паркоместо не найдено' });
    const ex = await db.queryOne('select ID from PEOPLE_GARAGE where PEOPLEID = ? and GARAGEID = ?', [id, garageId]);
    if (ex) return res.status(409).json({ error: 'Это паркоместо уже прикреплено к этому жильцу' });
    await db.query(
      'insert into PEOPLE_GARAGE (PEOPLEID, GARAGEID, REGISTR, STATUS, NOTES) values (?, ?, current_timestamp, 0, null)',
      [id, garageId]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/parking/:garageId', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const garageId = parseInt(req.params.garageId, 10);
    if (!id || !garageId) return res.status(400).json({ error: 'Некорректные ID' });
    await db.query('delete from PEOPLE_GARAGE where PEOPLEID = ? and GARAGEID = ?', [id, garageId]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* --- Подсписки человека (каждый со своей пагинацией) -------------------------- */
function subPaging(req) {
  const size = Math.min(Math.max(parseInt(req.query.size, 10) || 10, 1), 100);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  return { size, page, offset: (page - 1) * size };
}

router.get('/:id/cards', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const { size, page, offset } = subPaging(req);

    const rows = await db.query(
      `select first ${size} skip ${offset}
              c.CARDSID, c.CARDNUM, c.ACTIVED, c.CARDTYPE, c.OPENDATE, c.CLOSEDATE, c.COMMENTS,
              pr.NAME as PROFILE_NAME
       from CARDS c left join PROFILE pr on pr.PROFILEID = c.PROFILEID
       where c.PEOPLEID = ? order by c.CARDSID desc`,
      [id]
    );
    const total = await db.queryOne('select count(*) as CNT from CARDS where PEOPLEID = ?', [id]);
    res.json({ rows, total: Number(total.cnt), page, size });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/cars', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const { size, page, offset } = subPaging(req);

    const rows = await db.query(
      `select first ${size} skip ${offset}
              c.CARID, c.STATENUM, c.MODELID, m.MODEL, b.BRAND, b.BRANDID
       from PEOPLE_CARS pc
       join CARS c on c.CARID = pc.CARID
       left join MODELS m on m.MODELID = c.MODELID
       left join BRANDS b on b.BRANDID = m.BRANDID
       where pc.PEOPLEID = ?
       order by c.CARID desc`,
      [id]
    );
    const total = await db.queryOne('select count(*) as CNT from PEOPLE_CARS where PEOPLEID = ?', [id]);
    res.json({ rows, total: Number(total.cnt), page, size });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/phones', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const { size, page, offset } = subPaging(req);

    const rows = await db.query(
      `select first ${size} skip ${offset}
              ID, PEOPLEID, PHONE, PHONE_TYPE, IS_PRIMARY, NOTES
       from PEOPLE_PHONES where PEOPLEID = ?
       order by IS_PRIMARY desc, ID`,
      [id]
    );
    const total = await db.queryOne('select count(*) as CNT from PEOPLE_PHONES where PEOPLEID = ?', [id]);
    res.json({ rows, total: Number(total.cnt), page, size });
  } catch (err) {
    next(err);
  }
});

/* --- Создание ---------------------------------------------------------------- */
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!String(b.LNAME || '').trim()) return res.status(400).json({ error: 'Укажите фамилию' });

    const row = await db.insertReturning(
      `insert into PEOPLE (LNAME, FNAME, SNAME, DEPID, PROFILEID, POST,
                           TABNUM, ADDRESS, EMAIL, PASSPORT, FLAGS, RESUME)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       returning PEOPLEID`,
      [
        String(b.LNAME).trim(),
        b.FNAME ? String(b.FNAME).trim() : '',
        b.SNAME ? String(b.SNAME).trim() : '',
        b.DEPID ? Number(b.DEPID) : null,
        b.PROFILEID ? Number(b.PROFILEID) : null,
        b.POST || null,
        b.TABNUM || null,
        b.ADDRESS || null,
        b.EMAIL || null,
        b.PASSPORT || null,
        b.FLAGS ? Number(b.FLAGS) : 1,
        b.RESUME || null
      ]
    );

    const id = row ? row.peopleid : null;
    const phone = normPhone(b.PHONE);
    if (phone) {
      const dup = await db.queryOne('select ID from PEOPLE_PHONES where PEOPLEID = ? and PHONE_NORM = ?', [id, phone]);
      if (!dup) {
        await db.query(
          `insert into PEOPLE_PHONES (PEOPLEID, PHONE, PHONE_NORM, PHONE_TYPE, IS_PRIMARY)
           values (?, ?, ?, 0, 1)`,
          [id, phone, phone]
        );
      }
    }
    res.status(201).json({ PEOPLEID: id });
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
    if (!String(b.LNAME || '').trim()) return res.status(400).json({ error: 'Укажите фамилию' });

    const exists = await db.queryOne('select PEOPLEID from PEOPLE where PEOPLEID = ?', [id]);
    if (!exists) return res.status(404).json({ error: 'Человек не найден' });

    await db.query(
      `update PEOPLE set LNAME = ?, FNAME = ?, SNAME = ?, DEPID = ?,
              PROFILEID = coalesce(?, PROFILEID),
              POST = ?, TABNUM = ?, ADDRESS = ?, EMAIL = ?, PASSPORT = ?,
              FLAGS = coalesce(?, FLAGS), RESUME = ?
       where PEOPLEID = ?`,
      [
        String(b.LNAME).trim(),
        b.FNAME ? String(b.FNAME).trim() : '',
        b.SNAME ? String(b.SNAME).trim() : '',
        b.DEPID ? Number(b.DEPID) : null,
        b.PROFILEID ? Number(b.PROFILEID) : null,
        b.POST || null,
        b.TABNUM || null,
        b.ADDRESS || null,
        b.EMAIL || null,
        b.PASSPORT || null,
        b.FLAGS === undefined || b.FLAGS === null ? null : Number(b.FLAGS),
        b.RESUME || null,
        id
      ]
    );

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* --- Удаление ---------------------------------------------------------------- */
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    await db.query('delete from PEOPLE where PEOPLEID = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;