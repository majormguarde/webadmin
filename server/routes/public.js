'use strict';

const express = require('express');
const db = require('../db');
const config = require('../config');

const router = express.Router();

async function counters() {
  return db.queryOne(
    `select
        (select count(*) from PEOPLE)                                as PEOPLE,
        (select count(*) from CARDS)                                 as CARDS,
        (select count(*) from CARDS where ACTIVED = 1)               as ACTIVE_CARDS,
        (select count(*) from CARS)                                  as CARS,
        (select count(*) from PEOPLE_PHONES)                         as PHONES,
        (select count(*) from DEP)                                   as DEPS,
        (select count(*) from PROFILE)                               as PROFILES,
        (select count(*) from GARAGE)                                as PARKING
     from rdb$database`
  );
}

/* --- Публичная статистика для лендинга --------------------------------------- */
router.get('/stats', async (req, res, next) => {
  try {
    const c = await counters();
    res.json({
      people: Number(c.people),
      cars: Number(c.cars),
      parking: Number(c.parking),
      cards: Number(c.cards),
      activeCards: Number(c.active_cards),
      phones: Number(c.phones),
      deps: Number(c.deps),
      profiles: Number(c.profiles)
    });
  } catch (err) {
    next(err);
  }
});

/* --- Общие настройки для фронта ---------------------------------------------- */
router.get('/config', (req, res) => {
  res.json({ title: config.app.title, org: config.app.org, authEnabled: config.auth.enabled });
});

/* --- Журнал возможностей для страницы помощи (без авторизации) ----------------- */
router.get('/faq', async (req, res, next) => {
  try {
    const faq = require('../faq');
    const categories = await faq.tree();
    res.json({
      version: faq.VERSION,
      categories: categories.map((c) => ({
        id: c.id,
        title: c.title,
        icon: c.icon,
        items: c.items.map((i) => ({ q: i.q, a: i.a, since: i.since }))
      }))
    });
  } catch (err) {
    next(err);
  }
});

module.exports = { router, counters };
