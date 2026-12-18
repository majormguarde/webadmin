/* Общие помощники для всех страниц. */
(function () {
  'use strict';

  const fmtNum = (n) => new Intl.NumberFormat('ru-RU').format(n || 0);

  const fmtDate = (v) => {
    if (!v) return '—';
    const d = new Date(v);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('ru-RU');
  };

  const fmtDateTime = (v) => {
    if (!v) return '—';
    const d = new Date(v);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  const fmtPhone = (v) => {
    const d = String(v || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.length === 11 && (d[0] === '7' || d[0] === '8')) {
      return `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9, 11)}`;
    }
    if (d.length === 10) {
      return `+7 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8, 10)}`;
    }
    return d;
  };

  const esc = (s) => String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const initials = (l, f, s) => {
    const a = String(l || '').trim().replace(/^\d+\s*/, '') || String(f || '').trim() || '?';
    const b = String(f || '').trim() || String(s || '').trim();
    return (a[0] || '?').toUpperCase() + (b[0] || '').toUpperCase();
  };

  const fio = (l, f, s) => [l, f, s].filter(Boolean).join(' ').trim();

  window.UI = { fmtNum, fmtDate, fmtDateTime, fmtPhone, esc, initials, fio };

  /* --- API --- */
  async function request(path, opts = {}) {
    const res = await fetch('/api' + path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      ...opts,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.status === 401) {
      /* на странице входа 401 — это «неверный пароль», а не истёкшая сессия */
      if (location.pathname.startsWith('/login')) {
        throw new Error((data && data.error) || 'Неверный логин или пароль');
      }
      location.href = '/login?next=' + encodeURIComponent(location.pathname + location.hash);
      throw new Error('Требуется вход');
    }
    if (!res.ok) throw new Error((data && data.error) || 'Ошибка запроса');
    return data;
  }

  window.API = {
    get: (p) => request(p),
    post: (p, body) => request(p, { method: 'POST', body }),
    put: (p, body) => request(p, { method: 'PUT', body }),
    del: (p) => request(p, { method: 'DELETE' })
  };

  /* --- Тост --- */
  window.toast = function (message, isError) {
    let wrap = document.querySelector('.toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    const el = document.createElement('div');
    el.className = 'toast-msg' + (isError ? ' error' : '');
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  };

  window.debounce = function (fn, ms) {
    let t;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
  };
})();
