'use strict';

const Firebird = require('node-firebird');
const config = require('./config');

/** Пул подключений: один общий на процесс. */
const pool = Firebird.pool(config.poolSize, {
  host: config.db.host,
  port: config.db.port,
  database: config.db.database,
  user: config.db.user,
  password: config.db.password,
  charset: config.db.charset,
  lowercase_keys: true,
  role: null
});

/** Запрос через пул. Возвращает массив строк. */
function query(sql, params = []) {
  return new Promise((resolve, reject) => {
    pool.get((err, db) => {
      if (err) return reject(err);
      db.query(sql, params, (e, rows) => {
        db.detach();
        if (e) return reject(e);
        resolve(rows || []);
      });
    });
  });
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows.length ? rows[0] : null;
}

/**
 * INSERT ... RETURNING: драйвер отдаёт одну строку объектом, а не массивом.
 * Возвращает первую строку в любом случае.
 */
async function insertReturning(sql, params = []) {
  const r = await query(sql, params);
  if (Array.isArray(r)) return r.length ? r[0] : null;
  return r || null;
}

/** Транзакция: fn(tr) получает объект с query/execute. */
function transaction(fn) {
  return new Promise((resolve, reject) => {
    pool.get((err, db) => {
      if (err) return reject(err);
      db.transaction(Firebird.ISOLATION_READ_COMMITTED, async (e, tr) => {
        if (e) {
          db.detach();
          return reject(e);
        }
        const tx = {
          query: (sql, params = []) =>
            new Promise((res, rej) => tr.query(sql, params, (x, r) => (x ? rej(x) : res(r || [])))),
          execute: () =>
            new Promise((res, rej) => tr.commit((x) => (x ? rej(x) : res())))
        };
        try {
          const result = await fn(tx);
          tr.commit((x) => {
            db.detach();
            x ? reject(x) : resolve(result);
          });
        } catch (err2) {
          tr.rollback(() => {
            db.detach();
            reject(err2);
          });
        }
      });
    });
  });
}

/* Пользовательские исключения базы: их текст хранится в кодировке NONE,
   поэтому драйвер отдаёт «кракозябры». Показываем понятный русский текст. */
const DB_EXCEPTIONS = {
  EX_CARDNUM_IN_USE: 'Этот номер карты уже используется.',
  EX_CARDNUM_ZERO: 'Номер карты не может быть нулевым.',
  EX_DEPNAME_IS_BLANK: 'Укажите название отдела.',
  EX_DOUBLE_SERIALNUM: 'Контроллер с таким серийным номером уже существует.',
  EX_INVALID_DUBLICATE_SERIAL: 'Контроллер с таким серийным номером уже существует.',
  EX_INVALID_ADDCONTR: 'Заполнены не все обязательные поля контроллера.',
  EX_INVALID_ADDCONV: 'Заполнены не все обязательные поля конвертера.',
  EX_DUMP_IS_FULL: 'Данные не помещаются в карту.',
  EX_HOTEL_INVALID_CARDNUM: 'Неверный номер карты.'
};

function exceptionName(msg) {
  const m = String(msg).match(/Exception \d+,\s*([A-Z0-9_]+)/);
  return m ? m[1] : null;
}

/** Ошибки Firebird: 23000 — нарушение уникальности, 23505 тоже. */
function isDuplicate(err) {
  const code = err && (err.code || err.gdscode || '');
  const msg = String((err && err.message) || '');
  const ex = exceptionName(msg);
  return (
    /23000|23505/.test(String(code)) ||
    /violation of PRIMARY or UNIQUE KEY/i.test(msg) ||
    /duplicate value/i.test(msg) ||
    (ex && /DUBLICATE|DOUBLE|IN_USE/i.test(ex) ? true : false)
  );
}

function isForeignKey(err) {
  const msg = String((err && err.message) || '');
  return /violation of FOREIGN KEY/i.test(msg) || /foreign key/i.test(msg);
}

/** Человекочитаемое сообщение для клиента. */
function friendlyError(err) {
  const msg = String((err && err.message) || err || 'Неизвестная ошибка');

  const ex = exceptionName(msg);
  if (ex && DB_EXCEPTIONS[ex]) return DB_EXCEPTIONS[ex];

  if (/violation of PRIMARY or UNIQUE KEY/i.test(msg)) {
    return msg.includes('PK_CONTR') || msg.includes('PK_CONV')
      ? 'Запись с таким ID уже существует — обновите страницу.'
      : 'Такая запись уже существует (нарушена уникальность).';
  }
  if (isDuplicate(err)) return 'Такая запись уже существует (нарушена уникальность).';
  if (isForeignKey(err)) return 'Связанная запись не найдена или ещё используется.';
  if (/Table unknown|Column unknown/i.test(msg)) return 'Ошибка структуры БД: ' + msg;
  if (ex) return 'Ошибка базы: ' + ex;
  return msg;
}

module.exports = { Firebird, pool, query, queryOne, insertReturning, transaction, isDuplicate, isForeignKey, friendlyError };
