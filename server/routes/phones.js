'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

const TYPES = [0, 1, 2, 3];

/* Цифры + приведение к виду 7XXXXXXXXXX (8… и 10 цифр → 7…) */
function normPhone(v) {
  let d = String(v || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
  else if (d.length === 10) d = '7' + d;
  return d;
}

/* Кто ещё в базе пользуется этим номером (для предупреждения) */
async function otherOwners(norm, exceptId) {
  const rows = await db.query(
    `select p.PEOPLEID, p.LNAME, p.FNAME, p.SNAME
     from PEOPLE_PHONES ph join PEOPLE p on p.PEOPLEID = ph.PEOPLEID
     where ph.PHONE_NORM = ? and ph.ID <> ?`,
    [norm, exceptId || 0]
  );
  return rows;
}

/* Два номера отличаются одной цифрой или перестановкой соседних */
function lookSimilar(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const diff = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
  if (diff.length === 1) return true;
  if (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]) return true;
  return false;
}

/* Похожие номера у этого же жильца */
async function similarOwn(peopleid, norm, exceptId) {
  const rows = await db.query(
    'select ID, PHONE, PHONE_NORM from PEOPLE_PHONES where PEOPLEID = ? and ID <> ?',
    [peopleid, exceptId || 0]
  );
  return rows.filter((r) => lookSimilar(norm, String(r.phone_norm || '')));
}

/* +7 (XXX) XXX-XX-XX для сообщений */
function humanPhone(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 11) return '+7 (' + d.slice(1, 4) + ') ' + d.slice(4, 7) + '-' + d.slice(7, 9) + '-' + d.slice(9, 11);
  return String(v || '');
}

function fioOf(r) {
  return [r.lname, r.fname, r.sname].filter(Boolean).join(' ') || 'без имени';
}

/* --- Телефоны человека -------------------------------------------------------- */
router.get('/person/:peopleid', async (req, res, next) => {
  try {
    const id = parseInt(req.params.peopleid, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const rows = await db.query(
      `select ID, PEOPLEID, PHONE, PHONE_TYPE, IS_PRIMARY, NOTES
       from PEOPLE_PHONES where PEOPLEID = ? order by IS_PRIMARY desc, ID`,
      [id]
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

/* --- Добавить телефон --------------------------------------------------------- */
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const peopleid = Number(b.PEOPLEID);
    const phone = normPhone(b.PHONE);
    if (!peopleid) return res.status(400).json({ error: 'Не указан человек' });
    if (phone.length < 5) return res.status(400).json({ error: 'Некорректный номер' });

    const type = TYPES.includes(Number(b.PHONE_TYPE)) ? Number(b.PHONE_TYPE) : 0;
    const primary = b.IS_PRIMARY ? 1 : 0;

    const own = await db.queryOne(
      'select ID from PEOPLE_PHONES where PEOPLEID = ? and PHONE_NORM = ?', [peopleid, phone]
    );
    if (own) return res.status(409).json({ error: 'У этого жильца уже есть такой номер' });

    if (primary) {
      await db.query('update PEOPLE_PHONES set IS_PRIMARY = 0 where PEOPLEID = ?', [peopleid]);
    }

    const row = await db.insertReturning(
      `insert into PEOPLE_PHONES (PEOPLEID, PHONE, PHONE_NORM, PHONE_TYPE, IS_PRIMARY, NOTES)
       values (?, ?, ?, ?, ?, ?) returning ID`,
      [peopleid, phone, phone, type, primary, b.NOTES || null]
    );

    const others = await otherOwners(phone, row ? row.id : 0);
    const similar = await similarOwn(peopleid, phone, row ? row.id : 0);
    const warnings = [];
    if (similar.length) warnings.push('Похоже на опечатку: у жильца уже есть ' + similar.map((r) => humanPhone(r.phone)).join(', '));
    if (others.length) warnings.push('Такой номер уже есть у ' + others.map(fioOf).join(', '));
    res.status(201).json({ ID: row ? row.id : null, warning: warnings.join('. ') || null });
  } catch (err) {
    next(err);
  }
});

/* --- Изменить телефон --------------------------------------------------------- */
router.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    const b = req.body || {};
    const phone = normPhone(b.PHONE);
    if (phone.length < 5) return res.status(400).json({ error: 'Некорректный номер' });

    const row = await db.queryOne('select PEOPLEID from PEOPLE_PHONES where ID = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Телефон не найден' });

    const type = TYPES.includes(Number(b.PHONE_TYPE)) ? Number(b.PHONE_TYPE) : 0;
    const primary = b.IS_PRIMARY ? 1 : 0;

    const own = await db.queryOne(
      'select ID from PEOPLE_PHONES where PEOPLEID = ? and PHONE_NORM = ? and ID <> ?', [row.peopleid, phone, id]
    );
    if (own) return res.status(409).json({ error: 'У этого жильца уже есть такой номер' });

    if (primary) {
      await db.query('update PEOPLE_PHONES set IS_PRIMARY = 0 where PEOPLEID = ?', [row.peopleid]);
    }

    await db.query(
      `update PEOPLE_PHONES set PHONE = ?, PHONE_NORM = ?, PHONE_TYPE = ?, IS_PRIMARY = ?, NOTES = ? where ID = ?`,
      [phone, phone, type, primary, b.NOTES || null, id]
    );

    const others = await otherOwners(phone, id);
    const similar = await similarOwn(row.peopleid, phone, id);
    const warnings = [];
    if (similar.length) warnings.push('Похоже на опечатку: у жильца уже есть ' + similar.map((r) => humanPhone(r.phone)).join(', '));
    if (others.length) warnings.push('Такой номер уже есть у ' + others.map(fioOf).join(', '));
    res.json({ ok: true, warning: warnings.join('. ') || null });
  } catch (err) {
    next(err);
  }
});

/* --- Удалить телефон ---------------------------------------------------------- */
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Некорректный ID' });
    await db.query('delete from PEOPLE_PHONES where ID = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
