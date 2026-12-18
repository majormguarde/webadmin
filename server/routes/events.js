'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

const ACTION_LABELS = {
  DELETE_CARD: 'Удаление карты',
  ADD_CARD: 'Выдача карты',
  UPDATE_CARD: 'Изменение карты',
  DELETE_PEOPLE: 'Удаление человека',
  ADD_PEOPLE: 'Добавление человека',
  UPDATE_PEOPLE: 'Изменение человека'
};

function toTime(v) {
  if (!v) return 0;
  const d = new Date(v);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

/*
 * Живая лента событий: три источника, объединяются и сортируются по времени.
 *   1) EVENTS — проходы/срабатывания СКУД (в этой копии базы пока пусто);
 *   2) LOG_ACTIONS — журнал действий (удаление карт и пр.);
 *   3) CARDS — выданные карты (по последним добавленным).
 */
router.get('/', async (req, res, next) => {
  try {
    const size = Math.min(Math.max(parseInt(req.query.size, 10) || 8, 1), 50);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * size;
    const need = offset + size;

    const [events, logs, cards, cEvents, cLogs, cCards] = await Promise.all([
      db.query(
        `select first ${need}
                e.EVENTSID, e.EVENTSDATE, e.EVENTSCODE, e.CARDNUM, e.READERID,
                r.NAME as READER_NAME,
                (select first 1 p.PEOPLEID from CARDS c join PEOPLE p on p.PEOPLEID = c.PEOPLEID
                  where c.CARDNUM = e.CARDNUM) as PEOPLEID,
                (select first 1 p.LNAME from CARDS c join PEOPLE p on p.PEOPLEID = c.PEOPLEID
                  where c.CARDNUM = e.CARDNUM) as LNAME,
                (select first 1 p.FNAME from CARDS c join PEOPLE p on p.PEOPLEID = c.PEOPLEID
                  where c.CARDNUM = e.CARDNUM) as FNAME,
                (select first 1 p.SNAME from CARDS c join PEOPLE p on p.PEOPLEID = c.PEOPLEID
                  where c.CARDNUM = e.CARDNUM) as SNAME
         from EVENTS e
         left join READER r on r.READERID = e.READERID
         order by e.EVENTSID desc`
      ),
      db.query(
        `select first ${need}
                l.LOGID, l.LOGDATE, l.ACTION_TYPE, l.TABLE_NAME, l.CARDNUM, l.PEOPLEID,
                l.DETAILS, l.APP_USER,
                (select first 1 p.LNAME from PEOPLE p where p.PEOPLEID = l.PEOPLEID) as LNAME,
                (select first 1 p.FNAME from PEOPLE p where p.PEOPLEID = l.PEOPLEID) as FNAME,
                (select first 1 p.SNAME from PEOPLE p where p.PEOPLEID = l.PEOPLEID) as SNAME
         from LOG_ACTIONS l
         order by l.LOGID desc`
      ),
      db.query(
        `select first ${need}
                c.CARDSID, c.CARDNUM, c.OPENDATE, c.ACTIVED, c.CARDTYPE, c.COMMENTS,
                c.PEOPLEID, p.LNAME, p.FNAME, p.SNAME,
                pr.NAME as PROFILE_NAME
         from CARDS c
         left join PEOPLE p on p.PEOPLEID = c.PEOPLEID
         left join PROFILE pr on pr.PROFILEID = c.PROFILEID
         order by c.CARDSID desc`
      ),
      db.queryOne('select count(*) as CNT from EVENTS'),
      db.queryOne('select count(*) as CNT from LOG_ACTIONS'),
      db.queryOne('select count(*) as CNT from CARDS')
    ]);

    const items = [];

    for (const e of events) {
      items.push({
        kind: 'event',
        ts: e.eventsdate,
        time: e.eventsdate,
        title: `Событие #${e.eventscode === null ? '—' : e.eventscode}`,
        who: [e.lname, e.fname, e.sname].filter(Boolean).join(' ') || '—',
        detail: [e.reader_name ? 'Считыватель: ' + e.reader_name : null,
                 e.cardnum ? 'Карта № ' + e.cardnum : null].filter(Boolean).join(' · ') || '—',
        badge: 'badge-soft'
      });
    }

    for (const l of logs) {
      items.push({
        kind: 'log',
        ts: l.logdate,
        time: l.logdate,
        title: ACTION_LABELS[l.action_type] || l.action_type || 'Действие',
        who: [l.lname, l.fname, l.sname].filter(Boolean).join(' ') || (l.app_user || '—'),
        detail: [l.cardnum ? 'Карта № ' + l.cardnum : null,
                 l.table_name ? 'Таблица: ' + l.table_name : null].filter(Boolean).join(' · ') || '—',
        badge: 'badge-off'
      });
    }

    for (const c of cards) {
      items.push({
        kind: 'card',
        ts: c.opendate,
        time: c.opendate,
        title: 'Карта выдана',
        who: [c.lname, c.fname, c.sname].filter(Boolean).join(' ') || '—',
        detail: ['№ ' + c.cardnum,
                 c.profile_name ? c.profile_name : null,
                 c.actived ? 'активна' : 'заблокирована'].filter(Boolean).join(' · '),
        badge: c.actived ? 'badge-ok' : 'badge-off'
      });
    }

    items.sort((a, b) => toTime(b.ts) - toTime(a.ts));

    const total = Number(cEvents.cnt) + Number(cLogs.cnt) + Number(cCards.cnt);
    const rows = items.slice(offset, offset + size);

    res.json({ rows, total, page, size });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
