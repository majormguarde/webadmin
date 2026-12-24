'use strict';

const express = require('express');
const db = require('../db');
const { counters } = require('./public');

const router = express.Router();

/* --- Данные для обзора: только люди, машины, карты ---------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const c = await counters();
    res.json({
      counters: {
        people: Number(c.people),
        cars: Number(c.cars),
        cards: Number(c.cards),
        parking: Number(c.parking)
      }
    });
  } catch (err) {
    next(err);
  }
});

/* --- План жильцов по домам ---------------------------------------------------
   Дом берём из адреса (улица + номер), остальных складываем в две корзины:
   «дом не указан» (в адресе только квартира) и «адрес не указан». */
const STREETS = {
  'МИЧУРИНСКИЙ': 'Мичуринский просп.',
  'УДАЛЬЦОВА': 'ул. Удальцова',
  'РАМЕНКИ': 'Раменки',
  'ЛЕНИНСКИЙ': 'Ленинский просп.',
  'ВЕРНАДСКОГО': 'просп. Вернадского',
  'КОСЫГИНА': 'ул. Косыгина',
  'ЛОБАЧЕВСКОГО': 'ул. Лобачевского',
  'ПАНФЕРОВА': 'ул. Панферова',
  'НАРОДНОГО ОПОЛЧЕНИЯ': 'ул. Народного Ополчения',
  'КРУПСКОЙ': 'ул. Крупской',
  'МОЛОЧНЫЙ': 'Молочный пер.',
  'НЕСВИЖСКИЙ': 'Несвижский пер.',
  'НОВОКУРКИНСКИЙ': 'Новокуркинское ш.',
  'КУКУЗЕМКА': 'Кукуземка',
  'ЛОДОЧНАЯ': 'ул. Лодочная',
  'БОЛЬШАЯ ДОРОГОМИЛОВСКАЯ': 'ул. Б. Дорогомиловская'
};

const norm = (s) => String(s || '').toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ').trim();
const streetRe = new RegExp('(' + Object.keys(STREETS).join('|') + ')[^0-9]{0,20}(\\d{1,3})(?:\\s*К(?:ОРП)?\\.?\\s*(\\d{1,2}))?');

function houseOf(addr) {
  const a = norm(addr);
  if (!a || a === 'НЕТ') return null;
  const m = a.match(streetRe);
  if (!m) return null;
  const street = STREETS[m[1]] || m[1];
  return `${street}, д. ${m[2]}${m[3] ? ' к' + m[3] : ''}`;
}

router.get('/houses', async (req, res, next) => {
  try {
    const rows = await db.query(
      `select p.PEOPLEID, p.LNAME, p.FNAME, p.SNAME, p.ADDRESS,
              (select count(*) from CARDS c where c.PEOPLEID = p.PEOPLEID) as CARDS_CNT,
              (select count(*) from PEOPLE_CARS pc where pc.PEOPLEID = p.PEOPLEID) as CARS_CNT,
              (select count(distinct c.COMMENTS) from CARDS c
                where c.PEOPLEID = p.PEOPLEID and c.COMMENTS is not null) as PANELS_CNT,
              (select first 1 c.COMMENTS from CARDS c
                where c.PEOPLEID = p.PEOPLEID and c.COMMENTS is not null
                order by c.COMMENTS) as PANEL,
              (select first 1 ph.PHONE from PEOPLE_PHONES ph
                where ph.PEOPLEID = p.PEOPLEID
                order by ph.IS_PRIMARY desc, ph.ID) as PHONE_MAIN
       from PEOPLE p
       order by p.LNAME, p.FNAME`
    );

    const groups = new Map();
    for (const r of rows) {
      let house = houseOf(r.address);
      let key;
      if (house) key = house;
      else if (norm(r.address) && norm(r.address) !== 'НЕТ') key = 'Дом не указан';
      else key = 'Адрес не указан';

      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({
        peopleid: Number(r.peopleid),
        lname: r.lname,
        fname: r.fname,
        sname: r.sname,
        address: r.address,
        cards: Number(r.cards_cnt),
        cars: Number(r.cars_cnt),
        panels: Number(r.panels_cnt),
        panel: r.panel,
        phone: r.phone_main
      });
    }

    const houses = [...groups.entries()]
      .map(([house, people]) => ({ house, count: people.length, people }))
      .sort((a, b) => {
        const auto = (h) => (h === 'Дом не указан' ? 1 : h === 'Адрес не указан' ? 2 : 0);
        if (auto(a.house) !== auto(b.house)) return auto(a.house) - auto(b.house);
        return b.count - a.count || a.house.localeCompare(b.house, 'ru');
      });

    res.json({ houses, total: rows.length });
  } catch (err) {
    next(err);
  }
});
module.exports = router;
