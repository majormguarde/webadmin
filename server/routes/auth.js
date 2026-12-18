'use strict';

const express = require('express');
const auth = require('../auth');
const config = require('../config');

const router = express.Router();

router.post('/login', (req, res) => {
  const { user, password } = req.body || {};
  if (!config.auth.enabled) {
    auth.setSession(res, config.auth.user);
    return res.json({ ok: true, user: config.auth.user });
  }
  if (!auth.checkCredentials(user, password)) {
    /* в лог пишем только логин и длину пароля — сам пароль не сохраняем */
    console.warn('[login] отказ: user=' + JSON.stringify(String(user || '')) +
      ' passLen=' + String(password || '').length +
      ' passTrimmedLen=' + String(password || '').trim().length +
      ' ip=' + (req.ip || ''));
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  auth.setSession(res, user);
  console.log('[login] вход: user=' + JSON.stringify(String(user)) + ' ip=' + (req.ip || ''));
  res.json({ ok: true, user });
});

router.post('/logout', (req, res) => {
  auth.clearSession(res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  const user = auth.currentUser(req);
  if (!user) return res.status(401).json({ error: 'Требуется вход' });
  res.json({ user });
});

module.exports = router;
