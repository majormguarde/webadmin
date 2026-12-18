(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е');

  /* слова запроса сравниваем по первым буквам: «склейка» находит «склеить» */
  function matches(text, query) {
    const t = norm(text);
    const q = norm(query).trim();
    if (!q) return true;
    return q.split(/\s+/).filter((w) => w.length >= 3).every((w) => {
      const stem = w.length >= 5 ? w.slice(0, 4) : w;
      return t.includes(stem);
    });
  }

  let cats = [];
  let version = '';

  /* журнал берём из базы; если API недоступен — из статичного файла */
  async function loadData() {
    try {
      const r = await fetch('/api/public/faq', { headers: { accept: 'application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      version = d.version || '';
      return Array.isArray(d.categories) ? d.categories : [];
    } catch (e) {
      const fallback = window.FEATURES || { categories: [] };
      version = fallback.version || '';
      return fallback.categories || [];
    }
  }

  function renderHeader() {
    const totalItems = cats.reduce((s, c) => s + c.items.length, 0);
    $('hpVersion').textContent = 'v' + (version || '—');
    $('hpTotals').textContent = `${cats.length} разделов, ${totalItems} возможностей`;
    document.title = `Помощь и частые вопросы — Guardee Admin ${version || ''}`.trim();
  }

  function renderNav() {
    $('hpNav').innerHTML = cats.map((c) => `
      <a class="hp-nav-item" href="#${esc(c.id)}" data-cat="${esc(c.id)}">
        <i class="bi ${esc(c.icon || 'bi-dot')}"></i>
        <span>${esc(c.title)}</span>
        <span class="hp-nav-count">${c.items.length}</span>
      </a>`).join('');
  }

  function render(filter) {
    const q = norm(filter).trim();

    const html = cats.map((c) => {
      const items = c.items.filter((it) => matches(it.q + ' ' + it.a, q));
      if (!items.length) return '';
      return `
        <section class="hp-cat" id="${esc(c.id)}">
          <div class="hp-cat-head">
            <span class="hp-cat-icon"><i class="bi ${esc(c.icon || 'bi-dot')}"></i></span>
            <span class="hp-cat-title">${esc(c.title)}</span>
            <span class="hp-cat-count">${items.length}${q && items.length !== c.items.length ? ' из ' + c.items.length : ''}</span>
          </div>
          ${items.map((it) => `
            <div class="hp-item${q ? ' is-open' : ''}">
              <button type="button" class="hp-q">
                <span class="hp-since">${esc(it.since || '')}</span>
                <span>${esc(it.q)}</span>
                <i class="bi bi-chevron-right hp-chev"></i>
              </button>
              <div class="hp-a">${esc(it.a)}</div>
            </div>`).join('')}
        </section>`;
    }).join('');

    $('hpContent').innerHTML = html || `
      <div class="hp-empty">
        <i class="bi bi-search"></i>
        Ничего не нашлось по запросу «${esc(filter)}».<br>
        Попробуйте «карта», «телефон», «склейка», «профиль» или «конвертер».
      </div>`;

    document.querySelectorAll('#hpContent .hp-q').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.closest('.hp-item').classList.toggle('is-open');
      });
    });

    document.querySelectorAll('.hp-nav-item').forEach((a) => {
      const cat = cats.find((c) => String(c.id) === a.getAttribute('data-cat'));
      const n = cat ? cat.items.filter((it) => matches(it.q + ' ' + it.a, q)).length : 0;
      a.querySelector('.hp-nav-count').textContent = String(n);
      a.style.display = n || !q ? '' : 'none';
    });
  }

  function observeSections() {
    if (!('IntersectionObserver' in window)) return;
    const navLinks = [...document.querySelectorAll('.hp-nav-item')];
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const id = en.target.id;
        navLinks.forEach((a) => a.classList.toggle('is-active', a.getAttribute('data-cat') === id));
      });
    }, { rootMargin: '-20% 0px -70% 0px' });
    document.querySelectorAll('.hp-cat').forEach((s) => observer.observe(s));
  }

  async function init() {
    cats = await loadData();
    renderHeader();
    renderNav();
    render('');

    let timer = null;
    $('hpSearch').addEventListener('input', (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => render(e.target.value), 130);
    });
    $('hpClear').addEventListener('click', () => {
      $('hpSearch').value = '';
      render('');
      $('hpSearch').focus();
    });

    observeSections();

    if (location.hash) {
      const el = document.getElementById(location.hash.slice(1));
      if (el) setTimeout(() => el.scrollIntoView({ block: 'start' }), 60);
    }
  }

  init();
})();
