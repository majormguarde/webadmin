'use strict';

const crypto = require('crypto');
const config = require('./config');

const COOKIE_NAME = 'gadmin';

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const mac = crypto.createHmac('sha256', config.auth.secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, mac] = parts;
  const expected = crypto.createHmac('sha256', config.auth.secret).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function currentUser(req) {
  const token = parseCookies(req.headers.cookie || '')[COOKIE_NAME];
  const payload = verify(token);
  return payload ? payload.user : null;
}

function setSession(res, user) {
  const payload = { user, exp: Date.now() + config.auth.ttlHours * 3600 * 1000 };
  const token = sign(payload);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${config.auth.ttlHours * 3600}`
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function checkCredentials(user, password) {
  return safeEqual(user || '', config.auth.user) && safeEqual(password || '', config.auth.password);
}

/** Middleware для API: пропускает только авторизованных. */
function requireAuth(req, res, next) {
  if (!config.auth.enabled) {
    req.user = config.auth.user;
    return next();
  }
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Требуется вход' });
  req.user = user;
  next();
}

/** Middleware для страниц: редирект на /login. */
function requirePage(req, res, next) {
  if (!config.auth.enabled || currentUser(req)) return next();
  res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
}

module.exports = {
  COOKIE_NAME,
  currentUser,
  setSession,
  clearSession,
  checkCredentials,
  requireAuth,
  requirePage
};
