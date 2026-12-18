'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

/* --- Справочники для форм ----------------------------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const [profiles, deps, brands, models, colors, points] = await Promise.all([
      db.query('select PROFILEID, NAME, PROF_TYPE from PROFILE order by NAME'),
      db.query('select DEPID, PARENTID, NAME from DEP order by NAME'),
      db.query('select BRANDID, BRAND from BRANDS order by BRAND'),
      db.query('select MODELID, BRANDID, MODEL from MODELS order by MODEL'),
      db.query('select COLORID, COLOR from COLORS order by COLOR'),
      db.query(`select c.CONTRID, c.NAME, cv.CVTNUM as CONV_NUM,
                       (select count(*) from READER r where r.CONTRID = c.CONTRID) as READERS_CNT
                from CONTR c left join CONV cv on cv.CONVID = c.CONVID
                where coalesce(c.FDELETE, 0) = 0
                order by c.NAME`)
    ]);
    res.json({ profiles, deps, brands, models, colors, points });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
