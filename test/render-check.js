/*
 * Проверка рендера панели без браузера: jsdom + реальный API.
 * Запускается: npm run check:ui
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const BASE = process.env.BASE || 'http://localhost:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const login = await fetch(BASE + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user: process.env.ADMIN_USER || 'admin', password: process.env.ADMIN_PASSWORD || 'admin' })
  });
  if (!login.ok) throw new Error('login failed: ' + login.status);
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const html = fs.readFileSync(path.join(ROOT, 'public', 'app.html'), 'utf8')
    .replace(/<script[^>]*><\/script>/g, '');

  const dom = new JSDOM(html, { url: BASE + '/app#/overview', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.fetch = (url, opts = {}) => fetch(new URL(url, BASE), { ...opts, headers: { ...(opts.headers || {}), cookie } });
  window.bootstrap = { Modal: class { show() {} hide() {} } };
  window.console = console;

  const errors = [];
  window.addEventListener('error', (e) => errors.push('window.error: ' + e.message));

  try {
    window.eval(fs.readFileSync(path.join(ROOT, 'public', 'js', 'api.js'), 'utf8'));
    window.eval(fs.readFileSync(path.join(ROOT, 'public', 'js', 'app.js'), 'utf8'));
  } catch (e) {
    errors.push('eval: ' + e.message);
  }

  const doc = window.document;
  const text = (el) => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();

  await sleep(2500);
  const overview = text(doc.getElementById('view'));
  console.log('route:', window.location.hash, '| title:', text(doc.getElementById('pageTitle')));
  console.log('overview has Люди/Машины/Карты:', ['Люди', 'Машины', 'Карты'].every((s) => overview.includes(s)));
  const nums = (overview.match(/\d[\d\s]{2,}/g) || []).map((s) => s.replace(/\s/g, ''));
  console.log('overview numbers rendered:', nums.slice(0, 3).join(' / '), '| count:', nums.length);
  console.log('overview blocks removed:', !overview.includes('Карты по профилям'));

  window.location.hash = '#/people';
  window.dispatchEvent(new window.Event('hashchange'));
  await sleep(2000);
  const peopleRows = doc.querySelectorAll('#peopleBody tr[data-id]');
  console.log('people rows:', peopleRows.length, '| pager:', text(doc.getElementById('peoplePager')).slice(0, 40));

  const withCars = [...peopleRows].some((r) => /[1-9]/.test(r.children[5] ? r.children[5].textContent : ''));
  console.log('people table has cars column values:', withCars);

  // карточка человека: открыть и пролистать вкладки
  peopleRows[0].click();
  await sleep(1500);
  const detail = text(doc.getElementById('personDetailBody'));
  console.log('person card opened:', detail.includes('Табельный') && detail.includes('Карты'));
  console.log('tabs:', [...doc.querySelectorAll('#personTabs [data-tab]')].map((a) => a.getAttribute('data-tab')).join(','));

  const carsTab = doc.querySelector('#personTabs [data-tab="cars"]');
  if (carsTab) {
    carsTab.click();
    await sleep(1200);
    const carsPane = text(doc.getElementById('personTabBody'));
    console.log('cars tab rendered:', carsPane.length > 0, '| has pager or empty:', carsPane.includes('из') || carsPane.includes('Машин нет'));
  }

  window.location.hash = '#/cars';
  window.dispatchEvent(new window.Event('hashchange'));
  await sleep(2000);
  const carRows = doc.querySelectorAll('#carsBody tr[data-id]');
  console.log('car rows:', carRows.length, '| sample:', text(carRows[0]).slice(0, 70));
  console.log('cars pager:', text(doc.getElementById('carsPager')).slice(0, 40));

  window.location.hash = '#/cards';
  window.dispatchEvent(new window.Event('hashchange'));
  await sleep(2000);
  const cardRows = doc.querySelectorAll('#cardsBody tr[data-id]');
  console.log('card rows:', cardRows.length, '| sample:', text(cardRows[0]).slice(0, 70));
  console.log('cards pager:', text(doc.getElementById('cardsPager')).slice(0, 40));

  console.log('JS errors:', errors.length ? errors : 'none');
  process.exit(errors.length ? 1 : 0);
}

main().catch((e) => { console.error('FAIL', e); process.exit(1); });
