/* Временная проверка «как в браузере»: jsdom грузит реальные скрипты с сервера. */
const { JSDOM } = require('jsdom');

const BASE = 'http://localhost:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const login = await fetch(BASE + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user: 'admin', password: 'admin' })
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const html = await (await fetch(BASE + '/app', { headers: { cookie } })).text();
  console.log('page has carModal/nav cars:', /id="carModal"/.test(html), /#\/cars/.test(html));
  console.log('scripts:', [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).join(' | '));

  const errors = [];
  const dom = new JSDOM(html, {
    url: BASE + '/app#/overview',
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = (url, opts = {}) =>
        fetch(new URL(url, BASE), { ...opts, headers: { ...(opts.headers || {}), cookie } });
      window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      window.addEventListener('error', (e) => errors.push('error: ' + (e.message || e.error)));
    }
  });

  const { window } = dom;
  window.addEventListener('error', (e) => errors.push('error: ' + (e.message || e.error)));
  window.addEventListener('unhandledrejection', (e) => errors.push('rejection: ' + e.reason));

  await new Promise((resolve) => window.addEventListener('load', resolve));
  await sleep(3000);

  const doc = window.document;
  const txt = (el) => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();

  console.log('bootstrap loaded:', typeof window.bootstrap, '| Modal:', typeof (window.bootstrap && window.bootstrap.Modal));
  console.log('route:', window.location.hash, '| title:', txt(doc.getElementById('pageTitle')));
  console.log('overview:', txt(doc.getElementById('view')).slice(0, 120));

  const evRows = doc.querySelectorAll('#eventsBody tr');
  const evHeader = doc.querySelector('#eventsBody') ? doc.querySelector('#eventsBody').closest('.card-soft').querySelector('.fw-semibold') : null;
  console.log('events table rendered:', evRows.length, '| header:', txt(evHeader).slice(0, 40));
  console.log('events pager:', txt(doc.getElementById('eventsPager')).slice(0, 40));
  console.log('live dot:', !!doc.querySelector('.live-dot'));

  window.location.hash = '#/people';
  window.dispatchEvent(new window.Event('hashchange'));
  await sleep(2000);
  const search = doc.getElementById('peopleSearch');
  if (search) {
    search.value = 'Демидов';
    search.dispatchEvent(new window.Event('input'));
    await sleep(1500);
  }
  const pRows = doc.querySelectorAll('#peopleBody tr[data-id]');
  if (pRows[0]) {
    pRows[0].click();
    await sleep(1800);
    const card = txt(doc.getElementById('personDetailBody'));
    console.log('person card has legacy rows:', ['Старое поле', 'Антипассбэк', 'Задержка'].filter((s) => card.includes(s)));
    console.log('person tab scroll containers:', doc.querySelectorAll('#personTabBody .table-scroll').length,
                '| rows in tab:', doc.querySelectorAll('#personTabBody table tbody tr').length,
                '| pager:', txt(doc.getElementById('personTabBody')).slice(-40));
  }
  console.log('legacy form inputs removed:', !doc.getElementById('pf-cardnum'), !doc.getElementById('pf-antipassback'), !doc.getElementById('pf-fdelay'));

  window.location.hash = '#/cars';
  window.dispatchEvent(new window.Event('hashchange'));
  await sleep(2500);
  const carRows = doc.querySelectorAll('#carsBody tr[data-id]');
  console.log('cars rows:', carRows.length, '| first:', txt(carRows[0]).slice(0, 60));
  console.log('cars pager:', txt(doc.getElementById('carsPager')).slice(0, 40));
  window.location.hash = '#/deps';
  window.dispatchEvent(new window.Event('hashchange'));
  await sleep(1800);
  console.log('deps rows:', doc.querySelectorAll('#depsBody tr[data-id]').length);

  window.location.hash = '#/profiles';
  window.dispatchEvent(new window.Event('hashchange'));
  await sleep(1800);
  console.log('profile rows:', doc.querySelectorAll('#profilesBody tr[data-id]').length);

  window.location.hash = '#/devices';
  window.dispatchEvent(new window.Event('hashchange'));
  await sleep(1800);
  console.log('conv rows:', doc.querySelectorAll('#convsBody tr[data-id]').length,
              '| contr rows:', doc.querySelectorAll('#contrsBody tr[data-id]').length);

  console.log('errors:', errors.length ? errors : 'none');

  window.close();
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
