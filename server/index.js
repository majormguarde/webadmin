'use strict';

const path = require('path');
const express = require('express');

const config = require('./config');
const db = require('./db');
const auth = require('./auth');

const publicRoutes = require('./routes/public');
const authRoutes = require('./routes/auth');
const statsRoutes = require('./routes/stats');
const peopleRoutes = require('./routes/people');
const cardsRoutes = require('./routes/cards');
const eventsRoutes = require('./routes/events');
const depsRoutes = require('./routes/deps');
const profilesRoutes = require('./routes/profiles');
const devicesRoutes = require('./routes/devices');
const carsRoutes = require('./routes/cars');
const phonesRoutes = require('./routes/phones');
const lookupsRoutes = require('./routes/lookups');
const faqRoutes = require('./routes/faq');
const parkingRoutes = require('./routes/parking');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

/* --- Страницы ----------------------------------------------------------------- */
app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

app.get('/login', (req, res) => {
  if (!config.auth.enabled || auth.currentUser(req)) return res.redirect('/app');
  res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

app.get('/app', auth.requirePage, (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'app.html')));

/* Помощь доступна и с лендинга, и из панели — авторизация не нужна */
app.get('/help', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'help.html')));

/* --- API ---------------------------------------------------------------------- */
app.use('/api/public', publicRoutes.router);
app.use('/api', authRoutes);
app.use('/api/stats', auth.requireAuth, statsRoutes);
app.use('/api/people', auth.requireAuth, peopleRoutes);
app.use('/api/cards', auth.requireAuth, cardsRoutes);
app.use('/api/cars', auth.requireAuth, carsRoutes);
app.use('/api/events', auth.requireAuth, eventsRoutes);
app.use('/api/deps', auth.requireAuth, depsRoutes);
app.use('/api/profiles', auth.requireAuth, profilesRoutes);
app.use('/api/devices', auth.requireAuth, devicesRoutes);
app.use('/api/phones', auth.requireAuth, phonesRoutes);
app.use('/api/lookups', auth.requireAuth, lookupsRoutes);
app.use('/api/faq', auth.requireAuth, faqRoutes);
app.use('/api/parking', auth.requireAuth, parkingRoutes);

app.use('/api', (req, res) => res.status(404).json({ error: 'Не найдено' }));

/* --- Статика ------------------------------------------------------------------ */
/* html/js/css должны проверяться на свежесть при каждом заходе:
   иначе браузер держит старый app.js и панель выглядит «сломанной».
   Долгий кэш — только для bootstrap из vendor. */
app.use(express.static(PUBLIC_DIR, {
  index: false,
  setHeaders(res, filePath) {
    if (filePath.includes(`${path.sep}vendor${path.sep}`)) {
      res.setHeader('Cache-Control', 'public, max-age=604800');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

/* --- Ошибки ------------------------------------------------------------------- */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const isDup = db.isDuplicate(err);
  console.error('[api]', req.method, req.originalUrl, '-', err.message);
  res.status(isDup ? 409 : 500).json({ error: db.friendlyError(err) });
});

const server = app.listen(config.port, () => {
  console.log(`Guardee Admin: http://localhost:${config.port}`);
  console.log(`БД: ${config.db.database}`);
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));

module.exports = app;
