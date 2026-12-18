'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

const bit = (v) => (v === undefined || v === '' || v === null ? 0 : Number(v) ? 1 : 0);
const intOrNull = (v) => (v === undefined || v === '' || v === null ? null : Number(v));

/* Версия прошивки конвертера из целого числа (как в Guardee):
   v<биты 8-15>.<биты 16-23>.<биты 0-7>, сдвиг логический. */
/* Модель контроллера по младшему байту CTRLTYPE (как в Guardee) */
const CTRL_MODELS = {
  0x21: 'Gate 2K',
  0x24: 'Matrix II Net',
  0x25: 'Z5R Net',
  0x27: 'Guard Net',
  0x28: 'Z5-R WEB'
};
function ctrlModelToStr(n) {
  if (n === null || n === undefined || n === '') return null;
  const v = Number(n);
  const model = CTRL_MODELS[v & 0xff];
  return model || String(v);
}

/* Режим конвертера (FMODE) */
const FMODE_NAMES = {
  0: 'Normal',
  1: 'Advanced',
  2: 'Test',
  3: 'Accept',
  10: 'Client',
  11: 'Server',
  12: 'Proxy'
};
const fwModeToStr = (n) => {
  if (n === null || n === undefined || n === '') return null;
  const v = Number(n);
  return FMODE_NAMES[v] || `Mode ${v}`;
};

function fwVerToStr(n) {
  if (n === null || n === undefined || n === '') return null;
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  return `v${(v >>> 8) & 0xff}.${(v >>> 16) & 0xff}.${v & 0xff}`;
}

/* ============================ КОНВЕРТЕРЫ ============================ */

router.get('/convs', async (req, res, next) => {
  try {
    const rows = await db.query(
      `select c.CONVID, c.CVTNUM, c.NAME, c.HOST, c.FWVERSION, c.FWVER, c.FMODE, c.LIC, c.MAXCTRL, c.REALCTRL,
              c.MAXKEYS, c.UNBAUND, c.FACTIVE, c.LASTACTIVETIME,
              (select count(*) from CONTR t where t.CONVID = c.CONVID) as CONTRS_CNT
       from CONV c
       order by c.CVTNUM`
    );
    const withVer = rows.map((r) => ({ ...r, fwver_text: fwVerToStr(r.fwver), fmode_text: fwModeToStr(r.fmode) }));
    res.json({ rows: withVer, total: withVer.length });
  } catch (err) {
    next(err);
  }
});

router.get('/convs/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const row = await db.queryOne(
      `select CONVID, CVTNUM, NAME, HOST, FWVERSION, FWVER, FMODE, MAXCTRL, MAXKEYS, UNBAUND, FACTIVE, LIC
       from CONV where CONVID = ?`,
      [id]
    );
    if (!row) return res.status(404).json({ error: 'Конвертер не найден' });
    const contrs = await db.queryOne('select count(*) as CNT from CONTR where CONVID = ?', [id]);
    res.json({ conv: { ...row, fwver_text: fwVerToStr(row.fwver), fmode_text: fwModeToStr(row.fmode) }, contrsCount: Number(contrs.cnt) });
  } catch (err) {
    next(err);
  }
});

router.post('/convs', async (req, res, next) => {
  try {
    const b = req.body || {};
    const num = Number(b.CVTNUM);
    if (!num) return res.status(400).json({ error: 'Укажите номер конвертера' });

    const row = await db.insertReturning(
      `insert into CONV (CVTNUM, NAME, HOST, FWVERSION, MAXCTRL, MAXKEYS, UNBAUND, FACTIVE)
       values (?, ?, ?, ?, ?, ?, ?, ?) returning CONVID`,
      [num, b.NAME || null, b.HOST || null, b.FWVERSION || null, Number(b.MAXCTRL) || 0, Number(b.MAXKEYS) || 0, bit(b.UNBAUND), bit(b.FACTIVE)]
    );
    res.status(201).json({ CONVID: row ? row.convid : null });
  } catch (err) {
    next(err);
  }
});

router.put('/convs/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};

    const exists = await db.queryOne('select CONVID from CONV where CONVID = ?', [id]);
    if (!exists) return res.status(404).json({ error: 'Конвертер не найден' });

    /* Номер, Host, прошивку, FMODE, MAXCTRL/MAXKEYS, активность выставляет сервер.
       Из интерфейса можно менять только название и признак «задействован» (UNBAUND). */
    const hasName = Object.prototype.hasOwnProperty.call(b, 'NAME');
    const hasUnbaund = Object.prototype.hasOwnProperty.call(b, 'UNBAUND');
    if (!hasName && !hasUnbaund) {
      return res.status(400).json({ error: 'Можно изменить только название и признак «задействован»' });
    }

    await db.query(
      `update CONV set NAME = coalesce(?, NAME), UNBAUND = coalesce(?, UNBAUND) where CONVID = ?`,
      [
        hasName ? (String(b.NAME).trim() || null) : null,
        hasUnbaund ? bit(b.UNBAUND) : null,
        id
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/convs/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const contrs = await db.queryOne('select count(*) as CNT from CONTR where CONVID = ?', [id]);
    if (Number(contrs.cnt) > 0) {
      return res.status(409).json({ error: `К конвертеру привязано контроллеров: ${contrs.cnt} — сначала отвяжите их` });
    }
    await db.query('delete from CONV where CONVID = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ============================ КОНТРОЛЛЕРЫ ============================ */

router.get('/contrs', async (req, res, next) => {
  try {
    const convId = parseInt(req.query.conv, 10) || 0;
    const rows = await db.query(
      `select t.CONTRID, t.CONVID, cv.NAME as CONV_NAME, cv.CVTNUM as CONV_NUM,
              t.NAME, t.ADDR, t.SERIALNUM, t.CTRLTYPE, t.SUBTYPE, t.FWVER,
              t.UNBAUND, t.DUALZONES, t.EXTMODES, t.DUALBANK, t.FACTIVE, t.MODE, t.LASTSESSION,
              (select count(*) from READER r where r.CONTRID = t.CONTRID) as READERS_CNT
       from CONTR t
       left join CONV cv on cv.CONVID = t.CONVID
       ${convId ? 'where t.CONVID = ' + convId : ''}
       order by cv.CVTNUM, t.ADDR, t.NAME`
    );
    const withModel = rows.map((r) => ({ ...r, ctrl_model: ctrlModelToStr(r.ctrltype) }));
    res.json({ rows: withModel, total: withModel.length });
  } catch (err) {
    next(err);
  }
});

router.get('/contrs/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const row = await db.queryOne(
      `select CONTRID, CONVID, NAME, ADDR, SERIALNUM, CTRLTYPE, SUBTYPE, FWVER,
              UNBAUND, DUALZONES, EXTMODES, DUALBANK, FACTIVE, MODE
       from CONTR where CONTRID = ?`,
      [id]
    );
    if (!row) return res.status(404).json({ error: 'Контроллер не найден' });

    const readers = await db.query(
      `select READERID, NAME, BUSADDR, OPENTIME, LETTIME, MAXTIME, FOPENDOOR
       from READER where CONTRID = ? order by READERID`,
      [id]
    );
    res.json({ contr: { ...row, ctrl_model: ctrlModelToStr(row.ctrltype) }, readers });
  } catch (err) {
    next(err);
  }
});

router.post('/contrs', async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!String(b.NAME || '').trim()) return res.status(400).json({ error: 'Укажите название контроллера' });

    const row = await db.insertReturning(
      `insert into CONTR (CONVID, NAME, ADDR, SERIALNUM, CTRLTYPE, SUBTYPE, FWVER,
                          UNBAUND, DUALZONES, EXTMODES, DUALBANK, FACTIVE, MODE)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) returning CONTRID`,
      [
        intOrNull(b.CONVID),
        String(b.NAME).trim(),
        Number(b.ADDR) || 0,
        Number(b.SERIALNUM) || 0,
        Number(b.CTRLTYPE) || 0,
        Number(b.SUBTYPE) || 0,
        b.FWVER || null,
        bit(b.UNBAUND),
        bit(b.DUALZONES),
        bit(b.EXTMODES),
        bit(b.DUALBANK),
        bit(b.FACTIVE),
        Number(b.MODE) || 0
      ]
    );
    res.status(201).json({ CONTRID: row ? row.contrid : null });
  } catch (err) {
    next(err);
  }
});

router.put('/contrs/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};
    if (!String(b.NAME || '').trim()) return res.status(400).json({ error: 'Укажите название контроллера' });

    const exists = await db.queryOne('select CONTRID from CONTR where CONTRID = ?', [id]);
    if (!exists) return res.status(404).json({ error: 'Контроллер не найден' });

    /* Конвертер, адрес, серийник, тип/модель и флаги выставляет сервер.
       Из интерфейса меняются только название, прошивка, режим и «задействован». */
    await db.query(
      `update CONTR set NAME = ?, FWVER = ?, MODE = ?, UNBAUND = ? where CONTRID = ?`,
      [
        String(b.NAME).trim(),
        b.FWVER === undefined ? null : (String(b.FWVER).trim() || null),
        b.MODE === undefined ? null : (Number(b.MODE) || 0),
        b.UNBAUND === undefined ? null : bit(b.UNBAUND),
        id
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
router.delete('/contrs/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    /* READER.CONTRID -> CONTR ON DELETE CASCADE: считыватели удалятся вместе */
    await db.query('delete from CONTR where CONTRID = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ============================ СЧИТЫВАТЕЛИ ============================ */

router.put('/readers/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};
    const exists = await db.queryOne('select READERID from READER where READERID = ?', [id]);
    if (!exists) return res.status(404).json({ error: 'Считыватель не найден' });

    await db.query(
      `update READER set NAME = ?, BUSADDR = ?, OPENTIME = ?, LETTIME = ?, MAXTIME = ?, FOPENDOOR = ?
       where READERID = ?`,
      [
        String(b.NAME || '').trim() || 'Считыватель',
        Number(b.BUSADDR) || 0,
        Number(b.OPENTIME) || 0,
        Number(b.LETTIME) || 0,
        Number(b.MAXTIME) || 0,
        bit(b.FOPENDOOR),
        id
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
