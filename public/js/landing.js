(function () {
  'use strict';

  document.getElementById('year').textContent = new Date().getFullYear();

  API.get('/public/stats')
    .then((s) => {
      document.querySelectorAll('[data-stat]').forEach((el) => {
        const key = el.getAttribute('data-stat');
        if (s[key] !== undefined) el.textContent = UI.fmtNum(s[key]);
      });
    })
    .catch(() => {
      document.querySelectorAll('[data-stat]').forEach((el) => { el.textContent = '—'; });
    });
})();
