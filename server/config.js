'use strict';

const fs = require('fs');
const path = require('path');

/** Простейшая загрузка .env без внешних зависимостей. */
function loadEnv() {
  const file = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    if (!line || /^\s*#/.test(line)) continue;
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnv();

const bool = (v, def) => (v === undefined ? def : /^(1|true|yes|on)$/i.test(String(v)));

module.exports = {
  port: Number(process.env.PORT || 8080),
  db: {
    host: process.env.FB_HOST || 'localhost',
    port: Number(process.env.FB_PORT || 3050),
    database: process.env.FB_DATABASE || 'F:/support/alexey/GUARDEE.FDB',
    user: process.env.FB_USER || 'SYSDBA',
    password: process.env.FB_PASSWORD || 'masterkey',
    charset: 'UTF8',
    lowercase_keys: true
  },
  poolSize: Number(process.env.DB_POOL || 4),
  auth: {
    enabled: bool(process.env.AUTH_ENABLED, true),
    user: process.env.ADMIN_USER || 'admin',
    password: process.env.ADMIN_PASSWORD || 'admin',
    secret: process.env.SESSION_SECRET || 'guardee-admin-dev-secret',
    ttlHours: Number(process.env.SESSION_TTL_HOURS || 12)
  },
  app: {
    title: process.env.APP_TITLE || 'Guardee Admin',
    org: process.env.APP_ORG || 'СКУД Guardee'
  }
};
