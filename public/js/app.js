(function () {
  'use strict';

  const { esc, fmtNum, fmtDate, fmtDateTime, fmtPhone, initials, fio } = window.UI;

  const $ = (id) => document.getElementById(id);

  /* Настройки интерфейса, которые живут между сессиями */
  const prefs = {
    key: (name) => 'gadmin.' + name,
    get(name, fallback) {
      try { const v = localStorage.getItem(prefs.key(name)); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
    },
    set(name, value) {
      try { localStorage.setItem(prefs.key(name), JSON.stringify(value)); } catch { /* приватный режим */ }
    }
  };

  /* размер страницы: запоминаем выбранный и проверяем, что он допустим */
  function pageSize(name, fallback, allowed) {
    const v = Number(prefs.get(name, fallback)) || fallback;
    return allowed.indexOf(v) >= 0 ? v : fallback;
  }

  const state = {
    lookups: null,
    route: '',
    people: { page: 1, size: pageSize('people.size', 15, [15, 25, 50, 100, 200]), q: '', field: prefs.get('people.field', 'all'), dep: '', point: '', sort: 'lname', dir: 'asc', selected: new Set(), rows: [] },
    cards: { page: 1, size: pageSize('cards.size', 15, [15, 25, 50, 100, 200]), q: '', status: '' },
    cars: { page: 1, size: pageSize('cars.size', 15, [15, 25, 50, 100, 200]), q: '', selected: new Set(), rows: [] },
    parking: { page: 1, size: pageSize('parking.size', 15, [15, 25, 50, 100, 200]), q: '', selected: new Set(), rows: [] }
  };

  const person = {
    id: null,
    tab: 'cards',
    name: '',
    profileid: null,
    detailOpen: false,
    cards: { page: 1, size: 15, total: 0 },
    cars: { page: 1, size: 15, total: 0 },
    phones: { page: 1, size: 15, total: 0 },
    parking: { page: 1, size: 15, total: 0 }
  };

  const eventsState = { page: 1, size: pageSize('events.size', 8, [8, 15, 25, 50]), total: 0, timer: null };

  const modals = {};

  function modal(name) {
    if (!modals[name]) modals[name] = new bootstrap.Modal($(name + 'Modal'));
    return modals[name];
  }

  const PHONE_TYPES = { 0: 'Мобильный', 1: 'Рабочий', 2: 'Домашний', 3: 'Другой' };

  /* «МИЧУРИНСКИЙ ПРОСПЕКТ» → «Мичуринский проспект» (тип улицы — со строчной) */
  const STREET_TYPES = ['проспект', 'улица', 'переулок', 'шоссе', 'бульвар', 'набережная', 'площадь', 'проезд', 'тупик'];
  const titleCase = (s) => String(s || '').toLowerCase().split(/(\s+)/).map((w, i) => {
    if (!w.trim()) return w;
    if (i > 0 && STREET_TYPES.includes(w)) return w;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join('');

  /* ---------- Справочники ---------- */
  async function lookups() {
    if (!state.lookups) state.lookups = await API.get('/lookups');
    return state.lookups;
  }

  /* Подписи фильтров с количеством: «Ворота (459)» */
  let filterCounts = { total: 0, deps: [], points: [] };

  function labelWithCount(base, cnt) {
    return base + (cnt === null || cnt === undefined ? '' : ' (' + fmtNum(cnt) + ')');
  }

  function stripCount(text) {
    return String(text || '').replace(/\s*\([\d\s\u00a0]+\)\s*$/, '');
  }

  function applyFilterCounts() {
    const depSel = $('peopleDep');
    if (depSel) {
      depSel.title = 'В скобках — количество пропусков (активных карт)';
      const map = new Map(filterCounts.deps.map((d) => [String(d.id), d.cnt]));
      [...depSel.options].forEach((opt, idx) => {
        if (idx === 0) { opt.textContent = labelWithCount('Все отделы', filterCounts.depsTotal); return; }
        const base = opt.getAttribute('data-base') || stripCount(opt.textContent);
        opt.setAttribute('data-base', base);
        opt.textContent = labelWithCount(base, map.has(opt.value) ? map.get(opt.value) : 0);
      });
    }

    const ptSel = $('peoplePoint');
    if (ptSel) {
      ptSel.title = 'В скобках — количество пропусков, открывающих точку';
      const map = new Map(filterCounts.points.map((x) => [String(x.id), x.cnt]));
      [...ptSel.options].forEach((opt, idx) => {
        if (idx === 0) { opt.textContent = labelWithCount('Все точки прохода', filterCounts.pointsTotal); return; }
        const base = opt.getAttribute('data-base') || stripCount(opt.textContent);
        opt.setAttribute('data-base', base);
        opt.textContent = labelWithCount(base, map.has(opt.value) ? map.get(opt.value) : 0);
      });
    }
  }

  async function loadFilterCounts(q, dep, point) {
    try {
      const d = await API.get('/people/filter-counts?field=' + encodeURIComponent(state.people.field || 'all') + '&q=' + encodeURIComponent(q || '') +
        '&dep=' + encodeURIComponent(dep || '') + '&point=' + encodeURIComponent(point || ''));
      filterCounts = d;
      applyFilterCounts();
    } catch (e) { /* счётчики не критичны */ }
  }

  function lkPoints() {
    return (state.lookups && state.lookups.points) || [];
  }

  function fillSelect(select, items, valueKey, labelKey, emptyLabel) {
    select.innerHTML = `<option value="">${esc(emptyLabel || '— не указан —')}</option>` +
      items.map((i) => `<option value="${i[valueKey]}">${esc(i[labelKey])}</option>`).join('');
  }

  function fillModels(select, brandid, selected) {
    const all = state.lookups ? state.lookups.models : [];
    const items = brandid ? all.filter((m) => String(m.brandid) === String(brandid)) : all;
    fillSelect(select, items, 'modelid', 'model', '— не указана —');
    if (selected) select.value = String(selected);
  }

  /* ---------- Пагинация ---------- */
  const PAGE_SIZES = [15, 25, 50, 100, 200];

  const SEARCH_PLACEHOLDER = {
    all: 'Фамилия, номер карты, телефон или адрес',
    fio: 'Фамилия, имя или отчество',
    card: 'Номер карты',
    phone: 'Телефон',
    address: 'Адрес',
    panel: 'Номер пульта'
  };

  function pagerHtml(page, total, size, opts) {
    const from = total ? (page - 1) * size + 1 : 0;
    const to = Math.min(page * size, total);
    const sizes = (opts && opts.sizes) || null;
    const sizeBox = sizes
      ? `<div class="d-flex align-items-center gap-2 me-3">
           <span class="small text-muted-2">Строк:</span>
           <select class="form-select form-select-sm pager-size" style="width:auto" title="Сколько строк показывать">
             ${sizes.map((s) => `<option value="${s}"${s === size ? ' selected' : ''}>${s}</option>`).join('')}
           </select>
         </div>`
      : '';
    return `<div class="d-flex justify-content-between align-items-center px-3 py-2 border-top">
      <div class="small text-muted-2">${total ? `${fmtNum(from)}–${fmtNum(to)} из ${fmtNum(total)}` : 'нет записей'}</div>
      <div class="d-flex align-items-center">
        ${sizeBox}
        <div class="btn-group">
          <button type="button" class="btn btn-sm btn-ghost" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}><i class="bi bi-chevron-left"></i></button>
          <button type="button" class="btn btn-sm btn-ghost" data-page="${page + 1}" ${to >= total ? 'disabled' : ''}><i class="bi bi-chevron-right"></i></button>
        </div>
      </div>
    </div>`;
  }

  function bindPager(root, onPage, onSize) {
    root.querySelectorAll('[data-page]').forEach((b) => {
      b.onclick = () => {
        const p = Number(b.getAttribute('data-page'));
        if (p > 0) onPage(p);
      };
    });
    const sel = root.querySelector('.pager-size');
    if (sel && onSize) {
      sel.onchange = () => onSize(Number(sel.value));
    }
  }

  /* ---------- Роутер ---------- */
  const TITLES = { overview: 'Обзор', people: 'Люди', cars: 'Машины', cards: 'Карты', parking: 'Паркоместа', deps: 'Отделы', profiles: 'Профили', devices: 'Оборудование', help: 'Помощь' };

  async function route() {
    stopEventsTimer();
    const name = (location.hash.replace(/^#\//, '') || 'overview').split('?')[0];
    state.route = TITLES[name] ? name : 'overview';
    $('pageTitle').textContent = TITLES[state.route];
    document.querySelectorAll('.sidebar .nav-link').forEach((a) => {
      a.classList.toggle('active', a.getAttribute('data-route') === state.route);
    });
    /* фоновая иллюстрация двора — только на обзоре */
    $('view').classList.toggle('view-overview', state.route === 'overview');
    if (state.route === 'overview') return renderOverview();
    if (state.route === 'people') return renderPeople();
    if (state.route === 'cars') return renderCars();
    if (state.route === 'cards') return renderCards();
    if (state.route === 'parking') return renderParking();
    if (state.route === 'deps') return renderDeps();
    if (state.route === 'profiles') return renderProfiles();
    if (state.route === 'help') return renderHelp();
    return renderDevices();
  }

  /* ---------- Помощь: журнал возможностей ---------------------------------------- */
  const faqState = { cats: [] };

  function docToast(res) {
    return res && res.doc ? 'Сохранено · журнал обновлён' : 'Сохранено';
  }

  async function renderHelp() {
    const view = $('view');
    view.innerHTML = '<div class="text-center py-5 text-muted-2">Загрузка…</div>';
    try {
      const d = await API.get('/faq');
      const cats = d.categories || [];
      faqState.cats = cats;
      const total = cats.reduce((s, c) => s + c.items.length, 0);

      view.innerHTML = `
        <div class="card-soft">
          <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
            <div class="fw-semibold"><i class="bi bi-journal-text me-1"></i>Журнал возможностей</div>
            <span class="badge badge-soft">${cats.length} разделов</span>
            <span class="badge badge-soft">${total} вопросов</span>
            <span class="small text-muted-2 ms-2">изменения попадают на страницу /help и в docs/FEATURES.md</span>
            <a class="btn btn-sm btn-ghost ms-auto" href="/help" target="_blank" rel="noopener">
              <i class="bi bi-box-arrow-up-right me-1"></i>Открыть /help
            </a>
            <button class="btn btn-sm btn-brand" id="faqAddCat"><i class="bi bi-plus-lg me-1"></i>Раздел</button>
          </div>
          <div class="p-3 p-md-4" id="faqList"></div>
        </div>`;

      $('faqAddCat').onclick = () => openFaqCatForm(null);

      const host = $('faqList');
      host.innerHTML = cats.length ? cats.map((c) => `
        <div class="faq-block">
          <div class="faq-block-head">
            <span class="faq-ic"><i class="bi ${esc(c.icon || 'bi-dot')}"></i></span>
            <span class="fw-semibold">${esc(c.title)}</span>
            <span class="badge badge-soft">${c.items.length}</span>
            <div class="ms-auto d-flex gap-1">
              <button class="btn btn-sm btn-ghost" data-cat-edit="${c.catId}" title="Переименовать раздел"><i class="bi bi-pencil"></i></button>
              <button class="btn btn-sm btn-ghost text-danger" data-cat-del="${c.catId}" data-cat-title="${esc(c.title)}" title="Удалить раздел"><i class="bi bi-trash"></i></button>
            </div>
          </div>
          <div class="faq-items">
            ${c.items.length ? c.items.map((it) => `
              <div class="faq-item">
                <div class="faq-q">
                  <span class="faq-since">${esc(it.since || '')}</span>
                  <span class="fw-semibold">${esc(it.q)}</span>
                </div>
                <div class="faq-a">${esc(it.a)}</div>
                <div class="faq-actions">
                  <button class="btn btn-sm btn-ghost" data-item-edit="${it.itemId}" title="Изменить"><i class="bi bi-pencil"></i></button>
                  <button class="btn btn-sm btn-ghost text-danger" data-item-del="${it.itemId}" title="Удалить"><i class="bi bi-trash"></i></button>
                </div>
              </div>`).join('') : '<div class="text-muted-2 small px-3 py-2">Вопросов пока нет</div>'}
          </div>
          <div class="p-2 border-top">
            <button class="btn btn-sm btn-ghost" data-item-add="${c.catId}"><i class="bi bi-plus-lg me-1"></i>Добавить вопрос</button>
          </div>
        </div>`).join('') : '<div class="empty-state"><i class="bi bi-journal-text"></i>Журнал пуст — добавьте первый раздел</div>';

      host.querySelectorAll('[data-item-add]').forEach((btn) => {
        btn.onclick = () => openFaqItemForm(null, Number(btn.getAttribute('data-item-add')));
      });

      host.querySelectorAll('[data-item-edit]').forEach((btn) => {
        const id = Number(btn.getAttribute('data-item-edit'));
        let found = null;
        for (const c of cats) {
          const it = c.items.find((x) => x.itemId === id);
          if (it) found = { ...it, catId: c.catId };
        }
        btn.onclick = () => openFaqItemForm(found, found ? found.catId : null);
      });

      host.querySelectorAll('[data-item-del]').forEach((btn) => {
        btn.onclick = () => {
          const id = Number(btn.getAttribute('data-item-del'));
          confirmDelete('Удалить вопрос?', 'Вопрос исчезнет из журнала и со страницы /help.', async () => {
            const res = await API.del('/faq/items/' + id);
            toast(docToast(res));
            renderHelp();
          });
        };
      });

      host.querySelectorAll('[data-cat-edit]').forEach((btn) => {
        const id = Number(btn.getAttribute('data-cat-edit'));
        const cat = cats.find((c) => c.catId === id);
        btn.onclick = () => openFaqCatForm(cat);
      });

      host.querySelectorAll('[data-cat-del]').forEach((btn) => {
        btn.onclick = () => {
          const id = Number(btn.getAttribute('data-cat-del'));
          const title = btn.getAttribute('data-cat-title');
          confirmDelete('Удалить раздел?', '«' + title + '» и все его вопросы будут удалены из журнала.', async () => {
            const res = await API.del('/faq/categories/' + id);
            toast(docToast(res));
            renderHelp();
          });
        };
      });
    } catch (e) {
      view.innerHTML = `<div class="alert alert-danger m-3">${esc(e.message)}</div>`;
    }
  }

  function openFaqCatForm(cat) {
    $('faqCatForm').reset();
    $('fcf-id').value = cat ? cat.catId : '';
    $('fcf-title').value = cat ? cat.title : '';
    $('fcf-icon').value = cat ? (cat.icon || 'bi-journal-text') : 'bi-journal-text';
    $('faqCatTitle').textContent = cat ? 'Изменить раздел' : 'Новый раздел';
    modal('faqCat').show();
  }

  function openFaqItemForm(item, catId) {
    $('faqItemForm').reset();
    $('fif-id').value = item ? item.itemId : '';
    $('fif-question').value = item ? item.q : '';
    $('fif-answer').value = item ? item.a : '';
    $('fif-since').value = item ? (item.since || '') : '';
    $('faqItemTitle').textContent = item ? 'Изменить вопрос' : 'Новый вопрос';

    $('fif-cat').innerHTML = faqState.cats.map((c) =>
      `<option value="${c.catId}"${Number(catId) === Number(c.catId) ? ' selected' : ''}>${esc(c.title)}</option>`).join('');
    modal('faqItem').show();
  }

  $('faqCatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('fcf-id').value;
    const payload = { TITLE: $('fcf-title').value.trim(), ICON: $('fcf-icon').value };
    if (!payload.TITLE) return toast('Укажите название раздела', true);
    try {
      const res = id ? await API.put('/faq/categories/' + id, payload) : await API.post('/faq/categories', payload);
      modal('faqCat').hide();
      toast(docToast(res));
      renderHelp();
    } catch (ex) { toast(ex.message, true); }
  });

  $('faqItemForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('fif-id').value;
    const payload = {
      CAT_ID: Number($('fif-cat').value),
      QUESTION: $('fif-question').value.trim(),
      ANSWER: $('fif-answer').value.trim(),
      SINCE: $('fif-since').value.trim()
    };
    if (!payload.QUESTION) return toast('Укажите вопрос', true);
    if (!payload.ANSWER) return toast('Укажите ответ', true);
    try {
      const res = id ? await API.put('/faq/items/' + id, payload) : await API.post('/faq/items', payload);
      modal('faqItem').hide();
      toast(docToast(res));
      renderHelp();
    } catch (ex) { toast(ex.message, true); }
  });

  /* ---------- Обзор: люди, машины, карты --------------------------------------- */
  /* 0 карт → холодный, 12+ → горячий */
  function cardLevel(n) {
    const v = Number(n) || 0;
    if (v <= 0) return 0;
    if (v === 1) return 1;
    if (v <= 3) return 2;
    if (v <= 6) return 3;
    if (v <= 11) return 4;
    return 5;
  }

  function showPlanTip(cell) {
    const tip = $('planTip');
    if (!tip) return;
    const fioText = cell.getAttribute('data-fio') || 'Жилец без имени';
    const phone = cell.getAttribute('data-phone');

    tip.innerHTML = `
      <div class="plan-tip-name">${esc(fioText)}</div>
      <div class="plan-tip-phone">${phone ? `<i class="bi bi-telephone-fill me-1"></i>${esc(fmtPhone(phone))}` : '<span class="text-muted-2">телефон не указан</span>'}</div>`;

    tip.classList.add('is-visible');

    const r = cell.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;

    let left = r.left + r.width / 2 - t.width / 2;
    left = Math.max(8, Math.min(left, vw - t.width - 8));

    let top = r.top - t.height - 10;
    if (top < 8) top = r.bottom + 10;
    top = Math.min(top, vh - t.height - 8);

    tip.style.left = Math.round(left + window.scrollX) + 'px';
    tip.style.top = Math.round(top + window.scrollY) + 'px';
  }

  function hidePlanTip() {
    const tip = $('planTip');
    if (tip) tip.classList.remove('is-visible');
  }

  async function loadHousesPlan() {
    const host = $('housesPlan');
    if (!host) return;
    try {
      const d = await API.get('/stats/houses');
      const total = $('housesTotal');
      if (total) total.textContent = `${d.total} жильцов · ${d.houses.length} домов`;

      const legend = `<div class="plan-legend">
        <span class="plan-legend-title">Карт у жильца:</span>
        ${[['0', 0], ['1', 1], ['2–3', 2], ['4–6', 3], ['7–11', 4], ['12+', 5]].map(([label, lvl]) => `<span class="plan-legend-item"><i class="plan-swatch lvl-${lvl}"></i>${label}</span>`).join('')}
      </div>`;

      host.innerHTML = legend + d.houses.map((h) => `
        <div class="house-block">
          <div class="d-flex align-items-center gap-2 mb-2">
            <button type="button" class="house-name house-link" data-house="${esc(h.house)}" title="Показать жильцов дома">${esc(h.house)}</button>
            <span class="badge badge-soft">${h.count}</span>
            <span class="small text-muted-2">нажмите на адрес — список жильцов и склейка</span>
          </div>
          <div class="house-grid">
            ${h.people.map((p) => `<button type="button" class="house-cell lvl-${cardLevel(p.cards)}${p.cards ? '' : ' is-empty'}${p.cars ? ' has-cars' : ''}" data-pid="${p.peopleid}" data-fio="${esc(fio(p.lname, p.fname, p.sname))}" data-phone="${esc(p.phone || '')}" aria-label="${esc(fio(p.lname, p.fname, p.sname))}">
              <span class="hc-name">${esc(initials(p.lname, p.fname, p.sname))}</span>
              <span class="hc-stats">
                <span class="hc-cards" title="карт: ${p.cards}"><i class="bi bi-credit-card-2-front"></i>${p.cards}</span>
                <span class="hc-cars" title="машин: ${p.cars}"><i class="bi bi-car-front"></i>${p.cars}</span>
              </span>
            </button>`).join('')}
          </div>
        </div>`).join('');

      host.querySelectorAll('[data-pid]').forEach((btn) => {
        btn.onclick = () => openPerson(Number(btn.getAttribute('data-pid')));
      });

      host.onmouseover = (e) => {
        const cell = e.target.closest('.house-cell');
        if (!cell) return;
        showPlanTip(cell);
      };
      host.onmouseout = (e) => {
        const cell = e.target.closest('.house-cell');
        if (!cell) return;
        if (e.relatedTarget && cell.contains(e.relatedTarget)) return;
        hidePlanTip();
      };

      host.querySelectorAll('button.house-link[data-house]').forEach((btn) => {
        const houseName = btn.getAttribute('data-house');
        const group = d.houses.find((h) => h.house === houseName);
        btn.onclick = () => openHouseResidents(houseName, group ? group.people : []);
      });
    } catch (e) {
      host.innerHTML = `<div class="alert alert-danger m-0">${esc(e.message)}</div>`;
    }
  }

  function openHouseResidents(house, people) {
    $('houseResidentsTitle').textContent = house;
    $('houseResidentsHint').textContent = `${people.length} жильцов`;

    const selected = new Set();
    const syncMerge = () => {
      $('houseMergeBtn').disabled = selected.size < 2;
      $('houseMergeCount').textContent = String(selected.size);
    };

    const rows = people.map((p) => `
      <tr data-id="${p.peopleid}" class="clickable">
        <td><input type="checkbox" class="form-check-input house-check" value="${p.peopleid}"></td>
        <td>
          <div class="fw-semibold">${esc(fio(p.lname, p.fname, p.sname))}</div>
          <div class="small text-muted-2">ID ${p.peopleid}${p.panel ? ' · пульт ' + esc(p.panel) : ''}</div>
        </td>
        <td class="small text-muted-2">${esc(p.address || '—')}</td>
        <td>${p.cards > 0 ? `<span class="badge badge-ok">${p.cards}</span>` : '<span class="text-muted-2">0</span>'}</td>
        <td>${p.cars > 0 ? `<span class="badge badge-soft">${p.cars}</span>` : '<span class="text-muted-2">0</span>'}</td>
        <td class="small">${p.phone ? esc(fmtPhone(p.phone)) : '<span class="text-muted-2">—</span>'}</td>
      </tr>`).join('');

    $('houseResidentsBody').innerHTML = people.length
      ? `<div class="table-responsive"><table class="table table-clean align-middle mb-0">
           <thead><tr><th style="width:36px"></th><th>Жилец</th><th>Адрес</th><th style="width:70px">Карт</th><th style="width:70px">Машин</th><th>Телефон</th></tr></thead>
           <tbody>${rows}</tbody>
         </table></div>`
      : '<div class="empty-state"><i class="bi bi-people"></i>В этом доме жильцов нет</div>';

    $('houseResidentsBody').querySelectorAll('.house-check').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = Number(cb.value);
        if (cb.checked) selected.add(id); else selected.delete(id);
        syncMerge();
      });
    });

    $('houseResidentsBody').querySelectorAll('tr[data-id]').forEach((tr) => {
      tr.addEventListener('click', (e) => {
        if (e.target.closest('input[type="checkbox"]')) return;
        modal('houseResidents').hide();
        openPerson(Number(tr.getAttribute('data-id')));
      });
    });

    $('houseMergeBtn').onclick = () => {
      const ids = [...selected];
      const picked = people
        .filter((p) => ids.includes(p.peopleid))
        .map((p) => ({ ...p, cards_cnt: p.cards, cars_cnt: p.cars }));
      openMergeModal(picked, ids, async () => {
        modal('houseResidents').hide();
        await loadHousesPlan();
      });
    };

    syncMerge();
    modal('houseResidents').show();
  }

  async function renderOverview() {
    const view = $('view');
    view.innerHTML = '<div class="text-center py-5 text-muted-2">Загрузка…</div>';
    try {
      const d = await API.get('/stats');
      const c = d.counters;
      const kpi = [
        { label: 'Люди', value: c.people, icon: 'bi-people', href: '#/people', color: 'var(--brand)' },
        { label: 'Машины', value: c.cars, icon: 'bi-car-front', href: '#/cars', color: '#0891b2' },
        { label: 'Карты', value: c.cards, icon: 'bi-credit-card-2-front', href: '#/cards', color: 'var(--ok)' },
        { label: 'Паркоместа', value: c.parking, icon: 'bi-p-square', href: '#/parking', color: '#7c3aed' }
      ];

      view.innerHTML = `
        <div class="row g-4 justify-content-center">
          ${kpi.map((k) => `
            <div class="col-12 col-sm-6 col-xl-3">
              <a href="${k.href}" class="text-decoration-none">
                <div class="card-soft kpi h-100">
                  <div class="d-flex justify-content-between align-items-start">
                    <div>
                      <div class="label">${k.label}</div>
                      <div class="value">${fmtNum(k.value)}</div>
                    </div>
                    <div class="icon" style="background:${k.color}1a;color:${k.color}"><i class="bi ${k.icon}"></i></div>
                  </div>
                  <div class="small text-muted-2 mt-2">Перейти к списку <i class="bi bi-arrow-right"></i></div>
                </div>
              </a>
            </div>`).join('')}
        </div>

        <div class="card-soft mt-4">
          <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
            <div class="fw-semibold"><i class="bi bi-buildings me-1"></i>План жильцов по домам</div>
            <span class="small text-muted-2">квадратик — жилец; нажмите, чтобы увидеть карты и машины</span>
            <span class="badge badge-soft ms-auto" id="housesTotal">…</span>
          </div>
          <div class="p-3 p-md-4" id="housesPlan"><div class="text-muted-2 small">Загрузка…</div></div>
        </div>

        <div class="card-soft mt-4">
          <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
            <div class="fw-semibold"><i class="bi bi-activity me-1"></i>Последние события</div>
            <span class="live-dot ms-1" title="Обновляется каждые 10 секунд"></span>
            <span class="small text-muted-2" id="eventsUpdated">обновлено только что</span>
            <button class="btn btn-sm btn-ghost ms-auto" id="eventsRefresh" title="Обновить">
              <i class="bi bi-arrow-clockwise"></i>
            </button>
          </div>
          <div class="table-responsive">
            <table data-colw="events" class="table table-clean mb-0 align-middle">
              <thead>
                <tr>
                  <th style="width:160px">Время</th>
                  <th style="width:190px">Событие</th>
                  <th>Кто</th>
                  <th>Детали</th>
                </tr>
              </thead>
              <tbody id="eventsBody"></tbody>
            </table>
          </div>
          <div id="eventsPager"></div>
        </div>`;

      eventsState.page = 1;
      await loadEvents();
      loadHousesPlan();
      startEventsTimer();
    } catch (e) {
      view.innerHTML = `<div class="alert alert-danger">${esc(e.message)}</div>`;
    }
  }

  /* ---------- Лента событий (живая) ---------- */
  function eventRow(r) {
    return `<tr>
      <td class="small text-muted-2 text-nowrap">${fmtDateTime(r.time)}</td>
      <td><span class="badge ${esc(r.badge)}">${esc(r.title)}</span></td>
      <td class="small">${esc(r.who)}</td>
      <td class="small text-muted-2">${esc(r.detail)}</td>
    </tr>`;
  }

  async function loadEvents() {
    const body = $('eventsBody');
    if (!body) return;
    const d = await API.get(`/events?page=${eventsState.page}&size=${eventsState.size}`);
    eventsState.total = d.total;
    body.innerHTML = d.rows.length
      ? d.rows.map(eventRow).join('')
      : '<tr><td colspan="4" class="empty-state"><i class="bi bi-activity"></i>Событий пока нет</td></tr>';
    $('eventsPager').innerHTML = pagerHtml(d.page, d.total, d.size, { sizes: [8, 15, 25, 50] });
    bindPager($('eventsPager'), (p) => { eventsState.page = p; loadEvents().catch(() => {}); }, (size) => {
      eventsState.size = size;
      prefs.set('events.size', size);
      eventsState.page = 1;
      loadEvents().catch(() => {});
    });
    const upd = $('eventsUpdated');
    if (upd) upd.textContent = 'обновлено ' + new Date().toLocaleTimeString('ru-RU');
    const btn = $('eventsRefresh');
    if (btn) btn.onclick = () => loadEvents().catch((e) => toast(e.message, true));
  }

  function startEventsTimer() {
    stopEventsTimer();
    eventsState.timer = setInterval(() => {
      if (document.hidden || state.route !== 'overview') return;
      loadEvents().catch(() => {});
    }, 10000);
  }

  function stopEventsTimer() {
    if (eventsState.timer) {
      clearInterval(eventsState.timer);
      eventsState.timer = null;
    }
  }

  /* ---------- Люди ---------- */
  async function renderPeople() {
    const view = $('view');
    view.innerHTML = `
      <div class="card-soft">
        <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
          <select class="form-select" id="peopleSearchField" style="max-width: 170px" title="По какому полю искать">
            <option value="all">Все поля</option>
            <option value="fio">ФИО</option>
            <option value="card">Номер карты</option>
            <option value="phone">Телефон</option>
            <option value="address">Адрес</option>
            <option value="panel">Пульт</option>
          </select>
          <div class="input-group" style="max-width: 420px">
            <span class="input-group-text bg-white"><i class="bi bi-search"></i></span>
            <input class="form-control" id="peopleSearch" placeholder="${esc(SEARCH_PLACEHOLDER[state.people.field] || SEARCH_PLACEHOLDER.all)}" value="${esc(state.people.q)}">
            <button type="button" class="btn btn-ghost ${state.people.q ? '' : 'd-none'}" id="peopleSearchClear" title="Очистить фильтр">
              <i class="bi bi-x-lg"></i>
            </button>
          </div>
          <select class="form-select" id="peopleDep" style="max-width: 240px" title="Фильтр по отделу">
            <option value="">Все отделы</option>
          </select>
          <select class="form-select" id="peoplePoint" style="max-width: 280px" title="Точка прохода: у кого есть активная карта, открывающая эту точку">
            <option value="">Все точки прохода</option>
          </select>
          <div class="ms-auto d-flex gap-2">
            <button class="btn btn-ghost" id="peopleMergeBtn" disabled title="Выберите две записи и более">
              <i class="bi bi-intersect me-1"></i>Склеить выбранные
              <span class="badge badge-soft ms-1" id="peopleMergeCount">0</span>
            </button>
            <button class="btn btn-brand" id="personAddBtn"><i class="bi bi-plus-lg me-1"></i>Добавить</button>
          </div>
        </div>
        <div class="table-responsive">
          <table data-colw="people" class="table table-clean align-middle">
            <thead>
              <tr>
                <th style="width:36px"><input type="checkbox" class="form-check-input" id="peopleSelectAll" title="Выбрать всех на странице"></th>
                <th style="width:70px">ID</th>
                <th class="clickable" data-sort="lname">Человек</th>
                <th class="clickable" data-sort="dep">Отдел</th>
                <th class="clickable" data-sort="address">Адрес</th>
                <th style="width:70px" title="Карты">Карт</th>
                <th style="width:70px" title="Машины">Машин</th>
                <th style="width:70px" title="Паркоместа">Парк.</th>
                <th title="Все телефоны жильца">Телефоны</th>
                <th style="width:160px"></th>
              </tr>
            </thead>
            <tbody id="peopleBody"></tbody>
          </table>
        </div>
        <div id="peoplePager"></div>
      </div>`;

    const depSelect = $('peopleDep');
    if (depSelect) {
      const pointSelect = $('peoplePoint');

      lookups().then((lk) => {
        const list = (lk.deps || []).slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru'));
        depSelect.innerHTML = '<option value="">Все отделы</option>' + list
          .map((d) => `<option value="${d.depid}" data-base="${esc(d.name || '')}">${esc(d.name || '')}</option>`).join('');
        depSelect.value = state.people.dep ? String(state.people.dep) : '';

        if (pointSelect) {
          pointSelect.innerHTML = '<option value="">Все точки прохода</option>' +
            (lk.points || []).map((pt) => `<option value="${pt.contrid}" data-base="${esc(pt.name)}">${esc(pt.name)}</option>`).join('');
          pointSelect.value = state.people.point ? String(state.people.point) : '';
        }
        applyFilterCounts();
      }).catch(() => {});

      depSelect.addEventListener('change', () => {
        state.people.dep = depSelect.value;
        state.people.page = 1;
        loadPeople();
      });

      if (pointSelect) {
        pointSelect.addEventListener('change', () => {
          state.people.point = pointSelect.value;
          state.people.page = 1;
          loadPeople();
        });
      }
    }

    const searchInput = $('peopleSearch');
    const clearBtn = $('peopleSearchClear');

    const fieldSelect = $('peopleSearchField');
    if (fieldSelect) {
      fieldSelect.value = state.people.field || 'all';
      fieldSelect.addEventListener('change', () => {
        state.people.field = fieldSelect.value;
        prefs.set('people.field', fieldSelect.value);
        searchInput.placeholder = SEARCH_PLACEHOLDER[fieldSelect.value] || SEARCH_PLACEHOLDER.all;
        state.people.page = 1;
        loadPeople();
      });
    }

    const toggleClear = () => clearBtn.classList.toggle('d-none', !searchInput.value);

    const applySearch = debounce(() => {
      state.people.q = searchInput.value.trim();
      state.people.page = 1;
      loadPeople();
    }, 300);

    searchInput.addEventListener('input', () => { toggleClear(); applySearch(); });

    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && searchInput.value) {
        e.preventDefault();
        clearSearch();
      }
    });

    function clearSearch() {
      searchInput.value = '';
      state.people.q = '';
      state.people.page = 1;
      toggleClear();
      loadPeople();
      searchInput.focus();
    }

    clearBtn.addEventListener('click', clearSearch);

    $('personAddBtn').addEventListener('click', () => openPersonForm(null));

    view.querySelectorAll('[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (state.people.sort === key) state.people.dir = state.people.dir === 'asc' ? 'desc' : 'asc';
        else { state.people.sort = key; state.people.dir = 'asc'; }
        loadPeople();
      });
    });

    $('peopleBody').addEventListener('click', (e) => {
      if (e.target.closest('input[type="checkbox"]')) return;
      const btn = e.target.closest('[data-action]');
      const row = e.target.closest('tr[data-id]');
      if (!row) return;
      const id = Number(row.getAttribute('data-id'));
      if (btn) {
        e.stopPropagation();
        if (btn.getAttribute('data-action') === 'edit') return openPersonForm(id);
        if (btn.getAttribute('data-action') === 'delete') return confirmDelete('Удалить человека?', (row.getAttribute('data-name') || '') + ' — удалятся также его карты, машины и телефоны.', async () => {
          await API.del('/people/' + id);
          loadPeople();
        });
      }
      openPerson(id);
    });

    const mergeBtn = $('peopleMergeBtn');
    const syncSelection = () => syncPeopleSelection();

    $('peopleSelectAll').addEventListener('change', (e) => {
      const on = e.target.checked;
      document.querySelectorAll('#peopleBody .people-check').forEach((cb) => {
        cb.checked = on;
        const id = Number(cb.value);
        if (on) state.people.selected.add(id);
        else state.people.selected.delete(id);
      });
      syncSelection();
    });

    $('peopleBody').addEventListener('change', (e) => {
      const cb = e.target.closest('.people-check');
      if (!cb) return;
      const id = Number(cb.value);
      if (cb.checked) state.people.selected.add(id);
      else state.people.selected.delete(id);
      syncSelection();
    });

    mergeBtn.addEventListener('click', () => {
      const ids = [...state.people.selected];
      const rows = state.people.rows.filter((r) => ids.includes(r.peopleid));
      openMergeModal(rows, ids, () => {
        state.people.selected.clear();
        syncPeopleSelection();
        loadPeople();
      });
    });
    syncSelection();

    await loadPeople();
  }

  function syncPeopleSelection() {
    const btn = $('peopleMergeBtn');
    const cnt = $('peopleMergeCount');
    if (!btn || !cnt) return;
    btn.disabled = state.people.selected.size < 2;
    cnt.textContent = String(state.people.selected.size);
  }

  const mergeCtx = { rows: [], ids: [], after: null };

  function openMergeModal(rows, ids, after) {
    if (!rows || rows.length < 2) return toast('Выберите хотя бы две записи', true);
    mergeCtx.rows = rows;
    mergeCtx.ids = ids;
    mergeCtx.after = after || null;

    const sorted = rows.slice().sort((a, b) => (b.cards_cnt - a.cards_cnt) || (a.peopleid - b.peopleid));
    $('mergeList').innerHTML = sorted.map((r, i) => `
      <label class="d-flex align-items-start gap-2 p-2 border rounded mb-2" style="cursor:pointer">
        <input type="radio" class="form-check-input mt-1" name="mergeKeep" value="${r.peopleid}" ${i === 0 ? 'checked' : ''}>
        <span class="small">
          <span class="fw-semibold">${esc(fio(r.lname, r.fname, r.sname))}</span>
          <span class="text-muted-2">— ID ${r.peopleid}, карт ${r.cards_cnt}${r.address ? ', ' + esc(r.address) : ''}</span>
          ${i === 0 ? '<span class="badge badge-ok ms-1">больше всего карт</span>' : ''}
        </span>
      </label>`).join('');
    $('mergeHint').textContent = 'Остальные записи будут удалены, их карты, телефоны и машины переедут на выбранную.';
    modal('merge').show();
  }

  function markSortHeaders(scope, sort, dir) {
    if (!scope) return;
    scope.querySelectorAll('[data-sort]').forEach((th) => {
      const active = th.getAttribute('data-sort') === sort;
      th.classList.toggle('sort-active', active);
      if (active) th.setAttribute('data-dir', dir); else th.removeAttribute('data-dir');
    });
  }

  async function loadPeople() {
    const p = state.people;
    const body = $('peopleBody');
    if (!body) return;
    body.innerHTML = '<tr><td colspan="10" class="text-center py-4 text-muted-2">Загрузка…</td></tr>';
    try {
      const d = await API.get(`/people?q=${encodeURIComponent(p.q)}&field=${p.field || 'all'}&dep=${p.dep || ''}&point=${p.point || ''}&page=${p.page}&size=${p.size}&sort=${p.sort}&dir=${p.dir}`);
      p.rows = d.rows;
      loadFilterCounts(p.q, p.dep, p.point);
      markSortHeaders($('view'), p.sort, p.dir);
      if (!d.rows.length) {
        body.innerHTML = `<tr><td colspan="10" class="empty-state"><i class="bi bi-people"></i>Никого не найдено</td></tr>`;
      } else {
        markSortHeaders($('view'), p.sort, p.dir);
        body.innerHTML = d.rows.map((r) => `
          <tr data-id="${r.peopleid}" data-name="${esc(fio(r.lname, r.fname, r.sname))}" class="clickable">
            <td><input type="checkbox" class="form-check-input people-check" value="${r.peopleid}" ${state.people.selected.has(r.peopleid) ? 'checked' : ''}></td>
            <td class="text-muted-2">${r.peopleid}</td>
            <td>
              <div class="d-flex align-items-center gap-2" style="min-width:0">
                <span class="avatar">${esc(initials(r.lname, r.fname, r.sname))}</span>
                <div class="text-truncate">
                  <span class="fw-semibold">${esc(fio(r.lname, r.fname, r.sname))}</span>${r.post ? ` <span class="small text-muted-2">${esc(r.post)}</span>` : ''}
                </div>
              </div>
            </td>
            <td class="text-muted-2 small">${esc(r.dep_name || '—')}</td>
                        <td class="small text-muted-2 text-truncate" style="max-width:240px" title="${esc(r.address || '')}">${esc(r.address || '—')}</td>
            <td>${r.cards_cnt > 0 ? `<span class="badge badge-ok">${r.cards_cnt}</span>` : '<span class="text-muted-2">0</span>'}${p.point ? ` <span class="badge badge-soft" title="карт, открывающих выбранную точку">${r.point_cards_cnt || 0} на точке</span>` : ''}</td>
            <td>${r.cars_cnt > 0 ? `<span class="badge badge-soft">${r.cars_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
            <td>${r.parking_cnt > 0 ? `<span class="badge badge-soft">${r.parking_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
            <td class="small">${(r.phones && r.phones.length)
              ? r.phones.map((ph) => `<div class="text-nowrap${ph.primary ? ' fw-semibold' : ' text-muted-2'}">${esc(fmtPhone(ph.phone))}${ph.primary ? ' <span class="badge badge-ok">осн.</span>' : ''}</div>`).join('')
              : (r.phone_main ? esc(fmtPhone(r.phone_main)) : '<span class="text-muted-2">—</span>')}</td>
            <td class="text-end text-nowrap">
              <button class="btn btn-sm btn-ghost" data-action="edit" title="Изменить"><i class="bi bi-pencil"></i></button>
              <button class="btn btn-sm btn-ghost text-danger" data-action="delete" title="Удалить"><i class="bi bi-trash"></i></button>
            </td>
          </tr>`).join('');
      }
      $('peoplePager').innerHTML = pagerHtml(d.page, d.total, d.size, { sizes: PAGE_SIZES });
      bindPager($('peoplePager'), (page) => { p.page = page; loadPeople(); }, (size) => {
        p.size = size;
        prefs.set('people.size', size);
        p.page = 1;
        loadPeople();
      });
    } catch (e) {
      body.innerHTML = `<tr><td colspan="10" class="text-danger p-3">${esc(e.message)}</td></tr>`;
    }
  }

  /* ---------- Карточка человека: три списка со своей пагинацией ---------------- */
  async function openPerson(id, keepTab) {
    person.id = id;
    person.detailOpen = true;
    if (!keepTab) {
      person.tab = 'cards';
      ['cards', 'cars', 'phones', 'parking'].forEach((k) => { person[k].page = 1; });
    }

    const body = $('personDetailBody');
    body.innerHTML = '<div class="text-center py-4 text-muted-2">Загрузка…</div>';
    modal('personDetail').show();

    try {
      const d = await API.get('/people/' + id);
      const p = d.person;
      const c = d.counts;
      const prof = state.lookups ? state.lookups.profiles.find((x) => x.profileid === p.profileid) : null;
      const dep = state.lookups ? state.lookups.deps.find((x) => x.depid === p.depid) : null;
      person.name = fio(p.lname, p.fname, p.sname);
      person.profileid = p.profileid;

      body.innerHTML = `
        <div class="d-flex align-items-center gap-3 mb-3">
          <span class="avatar" style="width:52px;height:52px;font-size:1.1rem">${esc(initials(p.lname, p.fname, p.sname))}</span>
          <div>
            <div class="h5 mb-0">${esc(fio(p.lname, p.fname, p.sname))}</div>
            <div class="small text-muted-2">ID ${p.peopleid}${p.post ? ' · ' + esc(p.post) : ''}</div>
          </div>
          <div class="ms-auto d-flex gap-1">
            ${prof ? `<span class="badge badge-soft">${esc(prof.name)}</span>` : ''}
            ${dep ? `<span class="badge badge-off">${esc(dep.name)}</span>` : ''}
            ${p.flags === 2 ? '<span class="badge bg-danger">заблокирован</span>' : ''}
          </div>
        </div>

        <div class="row g-3 small mb-4">
          <div class="col-6 col-md-4"><div class="text-muted-2">Табельный</div><div class="fw-semibold">${esc(p.tabnum || '—')}</div></div>
          <div class="col-6 col-md-4"><div class="text-muted-2">E-mail</div><div class="fw-semibold text-break">${esc(p.email || '—')}</div></div>
          <div class="col-6 col-md-4"><div class="text-muted-2">Дата рождения</div><div class="fw-semibold">${fmtDate(p.birthday)}</div></div>

          <div class="col-12"><div class="text-muted-2">Адрес</div><div class="fw-semibold">${esc(p.address || '—')}</div></div>
        </div>

        <ul class="nav nav-tabs mb-0" id="personTabs">
          <li class="nav-item"><a class="nav-link ${person.tab === 'cards' ? 'active' : ''}" href="#" data-tab="cards">Карты <span class="badge badge-soft" data-tab-count="cards">${c.cards}</span></a></li>
          <li class="nav-item"><a class="nav-link ${person.tab === 'cars' ? 'active' : ''}" href="#" data-tab="cars">Машины <span class="badge badge-soft" data-tab-count="cars">${c.cars}</span></a></li>
          <li class="nav-item"><a class="nav-link ${person.tab === 'phones' ? 'active' : ''}" href="#" data-tab="phones">Телефоны <span class="badge badge-soft" data-tab-count="phones">${c.phones}</span></a></li>
          <li class="nav-item"><a class="nav-link ${person.tab === 'parking' ? 'active' : ''}" href="#" data-tab="parking">Паркоместа <span class="badge badge-soft" data-tab-count="parking">${c.parking || 0}</span></a></li>
        </ul>
        <div class="card-soft" style="border-top-left-radius:0">
          <div id="personTabBody"></div>
        </div>`;

      $('personTabs').addEventListener('click', (e) => {
        const a = e.target.closest('[data-tab]');
        if (!a) return;
        e.preventDefault();
        person.tab = a.getAttribute('data-tab');
        document.querySelectorAll('#personTabs .nav-link').forEach((x) => x.classList.toggle('active', x === a));
        loadPersonTab();
      });
      await loadPersonTab();
    } catch (e) {
      body.innerHTML = `<div class="alert alert-danger m-3">${esc(e.message)}</div>`;
    }
  }

  function addBar(btnId, label) {
    return `<div class="p-2 d-flex justify-content-end border-bottom">
      <button type="button" class="btn btn-sm btn-brand" id="${btnId}"><i class="bi bi-plus-lg me-1"></i>${label}</button>
    </div>`;
  }

  async function loadPersonTab() {
    const host = $('personTabBody');
    if (!host) return;
    host.innerHTML = '<div class="p-4 text-center text-muted-2">Загрузка…</div>';
    const tab = person.tab;

    try {
      if (tab === 'cards') {
        const d = await API.get(`/people/${person.id}/cards?page=${person.cards.page}&size=${person.cards.size}`);
        person.cards.total = d.total;
        host.innerHTML = addBar('personAddCardBtn', 'Добавить карту') + (d.rows.length ? `
          <div class="table-scroll">
            <table data-colw="person-cards" class="table table-clean mb-0">
              <thead><tr><th>№ карты</th><th style="width:80px">Пульт</th><th>Профиль</th><th>Статус</th><th>Открыта</th><th>Закрыта</th><th style="width:90px"></th></tr></thead>
              <tbody>
                ${d.rows.map((c) => `
                  <tr>
                    <td class="fw-semibold">${fmtNum(c.cardnum)}</td>
                    <td class="fw-semibold">${esc(c.comments || '—')}</td>
                    <td class="small">${esc(c.profile_name || '—')}</td>
                    <td>${c.actived ? '<span class="badge badge-ok">активна</span>' : '<span class="badge badge-off">блок</span>'}</td>
                    <td class="small text-muted-2">${fmtDate(c.opendate)}</td>
                    <td class="small text-muted-2">${fmtDate(c.closedate)}</td>
                    <td class="text-end text-nowrap">
                      <button type="button" class="btn btn-sm btn-ghost" data-card-transfer="${c.cardsid}" data-card-num="${c.cardnum}" title="Передать другому жильцу"><i class="bi bi-arrow-left-right"></i></button>
                      <button type="button" class="btn btn-sm btn-ghost" data-card-edit="${c.cardsid}" title="Изменить"><i class="bi bi-pencil"></i></button>
                      <button type="button" class="btn btn-sm btn-ghost text-danger" data-card-del="${c.cardsid}" data-card-num="${c.cardnum}" title="Удалить"><i class="bi bi-trash"></i></button>
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>${pagerHtml(d.page, d.total, d.size)}`
          : '<div class="empty-state"><i class="bi bi-credit-card"></i>Карт нет</div>');
        bindPager(host, (page) => { person.cards.page = page; loadPersonTab(); });
        $('personAddCardBtn').onclick = () => openCardForm(null, { peopleid: person.id, name: person.name, profileid: person.profileid });

        host.querySelectorAll('[data-card-transfer]').forEach((btn) => {
          btn.onclick = () => openCardTransfer(
            Number(btn.getAttribute('data-card-transfer')),
            Number(btn.getAttribute('data-card-num')),
            person.name || 'жильце'
          );
        });
        host.querySelectorAll('[data-card-edit]').forEach((btn) => {
          btn.onclick = () => openCardForm(Number(btn.getAttribute('data-card-edit')));
        });
        host.querySelectorAll('[data-card-del]').forEach((btn) => {
          btn.onclick = () => {
            const cardId = Number(btn.getAttribute('data-card-del'));
            const num = btn.getAttribute('data-card-num');
            confirmDelete('Удалить карту?', 'Карта № ' + fmtNum(num) + ' будет удалена.', async () => {
              await API.del('/cards/' + cardId);
              if (state.route === 'cards') loadCards();
              openPerson(person.id, true);
            });
          };
        });
      }

      if (tab === 'cars') {
        const d = await API.get(`/people/${person.id}/cars?page=${person.cars.page}&size=${person.cars.size}`);
        person.cars.total = d.total;
        host.innerHTML = addBar('personAddCarBtn', 'Добавить машину') + (d.rows.length ? `
          <div class="table-scroll">
            <table data-colw="person-cars" class="table table-clean mb-0">
              <thead><tr><th>Госномер</th><th>Марка</th><th>Модель</th><th style="width:90px"></th></tr></thead>
              <tbody>
                ${d.rows.map((c) => `
                  <tr>
                    <td class="fw-semibold">${esc(c.statenum || '—')}</td>
                    <td class="small">${esc(c.brand || '—')}</td>
                    <td class="small">${esc(c.model || '—')}</td>
                    <td class="text-end text-nowrap">
                      <button type="button" class="btn btn-sm btn-ghost" data-car-edit="${c.carid}" title="Изменить"><i class="bi bi-pencil"></i></button>
                      <button type="button" class="btn btn-sm btn-ghost text-danger" data-car-del="${c.carid}" data-car-num="${esc(c.statenum || '')}" title="Удалить"><i class="bi bi-trash"></i></button>
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>${pagerHtml(d.page, d.total, d.size)}`
          : '<div class="empty-state"><i class="bi bi-car-front"></i>Машин нет</div>');
        bindPager(host, (page) => { person.cars.page = page; loadPersonTab(); });
        $('personAddCarBtn').onclick = () => openCarForm(null, { peopleid: person.id, name: person.name });

        host.querySelectorAll('[data-car-edit]').forEach((btn) => {
          btn.onclick = () => openCarForm(Number(btn.getAttribute('data-car-edit')));
        });
        host.querySelectorAll('[data-car-del]').forEach((btn) => {
          btn.onclick = () => {
            const carId = Number(btn.getAttribute('data-car-del'));
            confirmDelete('Удалить машину?', 'Госномер ' + (btn.getAttribute('data-car-num') || '') + ' будет удалена.', async () => {
              await API.del('/cars/' + carId);
              if (state.route === 'cars') loadCars();
              openPerson(person.id, true);
            });
          };
        });
      }

      if (tab === 'phones') {
        const d = await API.get(`/people/${person.id}/phones?page=${person.phones.page}&size=${person.phones.size}`);
        person.phones.total = d.total;
        host.innerHTML = `
          ${d.rows.length ? `
          <div class="table-scroll">
            <table data-colw="person-phones" class="table table-clean mb-0">
              <thead><tr><th>Номер</th><th>Тип</th><th></th><th style="width:90px"></th></tr></thead>
              <tbody>
                ${d.rows.map((ph) => `
                  <tr>
                    <td class="fw-semibold">${esc(fmtPhone(ph.phone))}</td>
                    <td class="small">${esc(PHONE_TYPES[ph.phone_type] || 'Другой')}</td>
                    <td>${ph.is_primary ? '<span class="badge badge-ok">основной</span>' : ''}</td>
                    <td class="text-end text-nowrap">
                      <button type="button" class="btn btn-sm btn-ghost" data-phone-edit="${ph.id}" data-phone="${esc(ph.phone || '')}" data-phone-type="${ph.phone_type}" data-phone-primary="${ph.is_primary ? 1 : 0}" title="Изменить"><i class="bi bi-pencil"></i></button>
                      <button type="button" class="btn btn-sm btn-ghost text-danger" data-del-phone="${ph.id}" title="Удалить"><i class="bi bi-trash"></i></button>
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>` : '<div class="empty-state"><i class="bi bi-telephone"></i>Номеров нет</div>'}
          ${pagerHtml(d.page, d.total, d.size)}
          <div class="p-3 border-top d-flex flex-wrap gap-2 align-items-center">
            <input class="form-control form-control-sm" id="newPhone" placeholder="+7 (___) ___-__-__" style="max-width:220px">
            <select class="form-select form-select-sm" id="newPhoneType" style="max-width:150px">
              <option value="0">Мобильный</option>
              <option value="1">Рабочий</option>
              <option value="2">Домашний</option>
              <option value="3">Другой</option>
            </select>
            <div class="form-check d-flex align-items-center">
              <input class="form-check-input me-1" type="checkbox" id="newPhonePrimary">
              <label class="form-check-label small" for="newPhonePrimary">основной</label>
            </div>
            <button class="btn btn-sm btn-brand ms-auto" id="addPhoneBtn"><i class="bi bi-plus-lg me-1"></i>Добавить</button>
          </div>`;
        bindPager(host, (page) => { person.phones.page = page; loadPersonTab(); });

        $('addPhoneBtn').onclick = async () => {
          const phone = $('newPhone').value.replace(/\D/g, '');
          if (phone.length < 5) return toast('Введите номер', true);
          try {
            const res = await API.post('/phones', {
              PEOPLEID: person.id,
              PHONE: phone,
              PHONE_TYPE: Number($('newPhoneType').value),
              IS_PRIMARY: $('newPhonePrimary').checked
            });
            $('newPhone').value = '';
            toast(res && res.warning ? res.warning : 'Телефон добавлен');
            loadPersonTab();
          } catch (e) { toast(e.message, true); }
        };

        host.querySelectorAll('[data-phone-edit]').forEach((btn) => {
          btn.onclick = () => {
            $('pnf-id').value = btn.getAttribute('data-phone-edit');
            $('pnf-phone').value = btn.getAttribute('data-phone') || '';
            $('pnf-type').value = btn.getAttribute('data-phone-type') || '0';
            $('pnf-primary').checked = btn.getAttribute('data-phone-primary') === '1';
            modal('phone').show();
          };
        });
        host.querySelectorAll('[data-del-phone]').forEach((btn) => {
          btn.onclick = async () => {
            try {
              await API.del('/phones/' + btn.getAttribute('data-del-phone'));
              toast('Телефон удалён');
              loadPersonTab();
            } catch (e) { toast(e.message, true); }
          };
        });
      }

      if (tab === 'parking') {
        const d = await API.get(`/people/${person.id}/parking?page=${person.parking.page}&size=${person.parking.size}`);
        person.parking.total = d.total;
        host.innerHTML = `<div class="p-2 d-flex justify-content-end gap-2 border-bottom">
            <button type="button" class="btn btn-sm btn-ghost" id="personAddParkingBtn"><i class="bi bi-link-45deg me-1"></i>Прикрепить существующее</button>
            <button type="button" class="btn btn-sm btn-brand" id="personNewParkingBtn"><i class="bi bi-plus-lg me-1"></i>Новое паркоместо</button>
          </div>` + (d.rows.length ? `
          <div class="table-scroll">
            <table data-colw="person-parking" class="table table-clean mb-0">
              <thead><tr><th>Место</th><th style="width:70px">Линия</th><th style="width:100px">Площадь, м²</th><th>Описание</th><th style="width:150px"></th></tr></thead>
              <tbody>
                ${d.rows.map((g) => `
                  <tr>
                    <td class="fw-semibold">№ ${esc(g.number)}</td>
                    <td class="small text-muted-2">${g.line ? esc(g.line) : '—'}</td>
                    <td class="small">${g.square ? Number(g.square).toLocaleString('ru-RU') : '—'}</td>
                    <td class="small text-muted-2">${esc(g.descript || '—')}${g.notes ? ' · ' + esc(g.notes) : ''}</td>
                    <td class="text-end text-nowrap">
                      <button type="button" class="btn btn-sm btn-ghost" data-parking-edit="${g.garageid}" title="Изменить паркоместо"><i class="bi bi-pencil"></i></button>
                      <button type="button" class="btn btn-sm btn-ghost" data-parking-transfer="${g.garageid}" data-parking-num="${esc(g.number)}" title="Передать другому жильцу"><i class="bi bi-arrow-left-right"></i></button>
                      <button type="button" class="btn btn-sm btn-ghost text-danger" data-parking-detach="${g.garageid}" title="Открепить паркоместо"><i class="bi bi-x-lg"></i></button>
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>${pagerHtml(d.page, d.total, d.size)}`
          : '<div class="empty-state"><i class="bi bi-p-square"></i>Паркомест нет</div>');
        bindPager(host, (page) => { person.parking.page = page; loadPersonTab(); });
        $('personAddParkingBtn').onclick = () => openParkingLink('people', person.id);
        $('personNewParkingBtn').onclick = () => openParkingForm(null, { peopleid: person.id });
        host.querySelectorAll('[data-parking-edit]').forEach((btn) => {
          btn.onclick = () => openParkingForm(Number(btn.getAttribute('data-parking-edit')));
        });
        host.querySelectorAll('[data-parking-transfer]').forEach((btn) => {
          btn.onclick = () => openParkingTransfer(Number(btn.getAttribute('data-parking-transfer')), person.id, btn.getAttribute('data-parking-num'), person.name);
        });
        host.querySelectorAll('[data-parking-detach]').forEach((btn) => {
          btn.onclick = async () => {
            try {
              await API.del('/people/' + person.id + '/parking/' + btn.getAttribute('data-parking-detach'));
              toast('Паркоместо откреплено');
              openPerson(person.id, true);
              if (state.route === 'parking') loadParking();
            } catch (e) { toast(e.message, true); }
          };
        });
      }
    } catch (e) {
      host.innerHTML = `<div class="alert alert-danger m-3">${esc(e.message)}</div>`;
    }
  }

  /* ---------- Форма человека ---------- */
  /* --- Адрес: улица и дом из справочника STREET/HOUSE ------------------------ */
  let addressRefs = null;

  async function loadAddressRefs() {
    if (addressRefs) return addressRefs;
    const d = await API.get('/people/refs/address');
    addressRefs = d.streets || [];
    const sel = $('pf-street');
    sel.innerHTML = '<option value="">— улица —</option>' + addressRefs.map((s) =>
      `<option value="${s.id}">${esc(titleCase(s.name))}</option>`).join('');
    return addressRefs;
  }

  function streetById(id) {
    return (addressRefs || []).find((s) => String(s.id) === String(id)) || null;
  }

  function fillHouseSelect(streetId, houseNum) {
    const sel = $('pf-house');
    const street = streetById(streetId);
    const houses = street ? street.houses : [];
    sel.innerHTML = '<option value="">— дом —</option>' + houses.map((h) =>
      `<option value="${h.id}"${houseNum && String(h.num) === String(houseNum) ? ' selected' : ''}>${esc(h.label)}</option>`).join('');
    sel.disabled = !houses.length;
  }

  function composeAddress() {
    const street = streetById($('pf-street').value);
    const houseSel = $('pf-house');
    const house = street ? street.houses.find((h) => String(h.id) === String(houseSel.value)) : null;
    const kv = $('pf-kv').value.trim().replace(/^кв\.?\s*/i, '');

    const parts = [];
    if (street) parts.push(titleCase(street.name));
    if (house) parts.push('д. ' + house.label);
    if (kv) parts.push('кв. ' + kv);

    $('pf-address').value = parts.join(', ');
  }

  function parseAddressIntoFields(addr) {
    const a = String(addr || '').toUpperCase().replace(/Ё/g, 'Е');
    $('pf-street').value = '';
    fillHouseSelect('', null);
    $('pf-kv').value = '';

    if (!a) return;

    // улица: ищем по первому слову названия
    let street = null;
    for (const s of addressRefs || []) {
      const key = s.name.split(/\s+/)[0];
      if (key && a.includes(key)) { street = s; break; }
    }

    if (street) {
      $('pf-street').value = String(street.id);
      const after = a.slice(a.indexOf(street.name.split(/\s+/)[0]) + street.name.split(/\s+/)[0].length);
      const numMatch = after.match(/(\d{1,3})/);
      const houseNum = numMatch ? numMatch[1] : null;
      fillHouseSelect(street.id, houseNum);
    }

    const kvMatch = a.match(/КВ\.?\s*(\d+[А-ЯA-Z]?)/);
    if (kvMatch) $('pf-kv').value = kvMatch[1];
  }

  async function openPersonForm(id) {
    const lk = await lookups();
    fillSelect($('pf-depid'), lk.deps, 'depid', 'name');

    $('personForm').reset();
    $('pf-peopleid').value = '';
    $('personFormTitle').textContent = id ? 'Редактирование' : 'Новый человек';
    try { await loadAddressRefs(); } catch (e) { addressRefs = addressRefs || []; }
    $('pf-street').value = '';
    fillHouseSelect('', null);
    $('pf-kv').value = '';

    if (id) {
      try {
        const d = await API.get('/people/' + id);
        const p = d.person;
        $('pf-peopleid').value = p.peopleid;
        $('pf-lname').value = p.lname || '';
        $('pf-fname').value = p.fname || '';
        $('pf-sname').value = p.sname || '';
        $('pf-depid').value = p.depid || '';
        $('pf-post').value = p.post || '';
        $('pf-tabnum').value = p.tabnum || '';
        $('pf-email').value = p.email || '';
        $('pf-address').value = p.address || '';
        parseAddressIntoFields(p.address || '');
        $('pf-passport').value = p.passport || '';
        $('pf-resume').value = p.resume || '';
      } catch (e) { return toast(e.message, true); }
    }
    modal('personForm').show();
  }

  $('pf-street').addEventListener('change', () => {
    fillHouseSelect($('pf-street').value, null);
    composeAddress();
  });
  $('pf-house').addEventListener('change', composeAddress);
  $('pf-kv').addEventListener('input', composeAddress);
  $('pf-addr-reset').addEventListener('click', () => {
    $('pf-street').value = '';
    fillHouseSelect('', null);
    $('pf-kv').value = '';
    $('pf-address').value = '';
  });

  $('personForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('pf-peopleid').value;
    const payload = {
      LNAME: $('pf-lname').value.trim(),
      FNAME: $('pf-fname').value.trim(),
      SNAME: $('pf-sname').value.trim(),
      DEPID: $('pf-depid').value || null,
      POST: $('pf-post').value.trim(),
      TABNUM: $('pf-tabnum').value.trim(),
      EMAIL: $('pf-email').value.trim(),
      ADDRESS: $('pf-address').value.trim(),
      PASSPORT: $('pf-passport').value.trim(),
      RESUME: $('pf-resume').value.trim(),
    };
    if (!payload.LNAME) return toast('Укажите фамилию', true);
    const btn = $('personSaveBtn');
    btn.disabled = true;
    try {
      if (id) await API.put('/people/' + id, payload);
      else await API.post('/people', payload);
      modal('personForm').hide();
      toast(id ? 'Сохранено' : 'Человек добавлен');
      if (state.route === 'people') loadPeople();
      if (state.route === 'overview') renderOverview();
    } catch (ex) {
      toast(ex.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------- Паркоместа ---------- */
const PARKING_STATES = { 0: 'в работе', 1: 'ремонт', 2: 'закрыто' };
function parkingStateBadge(state) {
  const s = Number(state) || 0;
  const cls = s === 0 ? 'badge-ok' : (s === 1 ? 'badge-soft' : 'badge-off');
  return `<span class="badge ${cls}">${esc(PARKING_STATES[s] || '—')}</span>`;
}

const parkingLink = { mode: 'garage', garageId: 0, peopleId: 0, search: '', timer: null };
const parkingFormCtx = { peopleid: 0 };
const parkingTransfer = { garageId: 0, fromPeopleId: 0, toPeopleId: 0, timer: null };

function syncParkingSelection() {
  const n = state.parking.selected.size;
  const setCount = (btnId, cntId) => {
    const b = $(btnId);
    const c = $(cntId);
    if (b) b.disabled = !n;
    if (c) c.textContent = String(n);
  };
  setCount('parkingReleaseBtn', 'parkingReleaseCount');
  setCount('parkingDeleteBtn', 'parkingDeleteCount');
  const all = $('parkingSelectAll');
  if (all) {
    const cbs = [...document.querySelectorAll('#parkingBody .parking-check')];
    const checked = cbs.filter((cb) => cb.checked).length;
    all.checked = cbs.length > 0 && checked === cbs.length;
    all.indeterminate = checked > 0 && checked < cbs.length;
  }
}

async function renderParking() {
  const view = $('view');
  view.innerHTML = `
  <div class="card-soft">
    <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
      <div class="input-group" style="max-width: 380px">
        <span class="input-group-text bg-white"><i class="bi bi-search"></i></span>
        <input class="form-control" id="parkingSearch" placeholder="Номер места, ФИО или адрес владельца" value="${esc(state.parking.q)}">
      </div>
      <div class="ms-auto d-flex flex-wrap gap-2 align-items-center">
        <button class="btn btn-ghost" id="parkingReleaseBtn" disabled title="Снять владельцев с выбранных паркомест">
          <i class="bi bi-unlock me-1"></i>Освободить выбранные <span class="badge badge-soft ms-1" id="parkingReleaseCount">0</span>
        </button>
        <button class="btn btn-ghost text-danger" id="parkingDeleteBtn" disabled title="Удалить выбранные паркоместа">
          <i class="bi bi-trash me-1"></i>Удалить выбранные <span class="badge badge-soft ms-1" id="parkingDeleteCount">0</span>
        </button>
        <button class="btn btn-ghost text-danger" id="parkingReleaseAllBtn" title="Снять владельцев со всех паркомест"><i class="bi bi-unlock-fill me-1"></i>Освободить все</button>
        <a class="btn btn-ghost" href="#/people" title="Люди"><i class="bi bi-people me-1"></i>Люди</a>
        <button class="btn btn-brand" id="parkingAddBtn"><i class="bi bi-plus-lg me-1"></i>Добавить</button>
      </div>
    </div>
    <div class="table-responsive">
      <table data-colw="parking" class="table table-clean align-middle">
        <thead>
          <tr>
            <th style="width:36px"><input type="checkbox" class="form-check-input" id="parkingSelectAll" title="Выбрать всех на странице"></th>
            <th style="width:90px">Место</th>
            <th style="width:70px">Линия</th>
            <th>Владельцы</th>
            <th style="width:100px">Площадь, м²</th>
            <th style="width:110px">Состояние</th>
            <th>Описание</th>
            <th style="width:140px"></th>
          </tr>
        </thead>
        <tbody id="parkingBody"></tbody>
      </table>
    </div>
    <div id="parkingPager"></div>
  </div>`;

  $('parkingSearch').addEventListener('input', debounce((e) => {
    state.parking.q = e.target.value.trim();
    state.parking.page = 1;
    loadParking();
  }, 300));
  $('parkingAddBtn').addEventListener('click', () => openParkingForm(null));
  $('parkingBody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    const row = e.target.closest('tr[data-id]');
    if (!row || !btn) return;
    const id = Number(row.getAttribute('data-id'));
    const act = btn.getAttribute('data-action');
    if (act === 'edit') return openParkingForm(id);
    if (act === 'owners') return openParkingLink('garage', id);
    if (act === 'delete') return confirmDelete('Удалить паркоместо?', 'Паркоместо № ' + row.getAttribute('data-num') + ' будет удалено, привязки к жильцам снимутся.', async () => {
      await API.del('/parking/' + id);
      loadParking();
      if (person.detailOpen) openPerson(person.id, true);
    });
  });

  const syncSelection = () => syncParkingSelection();
  $('parkingSelectAll').addEventListener('change', (e) => {
    const on = e.target.checked;
    document.querySelectorAll('#parkingBody .parking-check').forEach((cb) => {
      cb.checked = on;
      const id = Number(cb.value);
      if (on) state.parking.selected.add(id); else state.parking.selected.delete(id);
    });
    syncSelection();
  });
  $('parkingBody').addEventListener('change', (e) => {
    const cb = e.target.closest('.parking-check');
    if (!cb) return;
    const id = Number(cb.value);
    if (cb.checked) state.parking.selected.add(id); else state.parking.selected.delete(id);
    syncSelection();
  });
  $('parkingReleaseBtn').addEventListener('click', () => {
    const ids = [...state.parking.selected];
    if (!ids.length) return;
    confirmDelete('Освободить выбранные паркоместа?', `С выбранных мест (${ids.length}) будут сняты все владельцы. Сами места останутся.`, async () => {
      const r = await API.post('/parking/bulk', { action: 'release', ids });
      state.parking.selected.clear();
      syncParkingSelection();
      loadParking();
      if (person.detailOpen) openPerson(person.id, true);
      return { toast: `Освобождено связей: ${r.released || 0}` };
    }, { ok: 'Освободить' });
  });
  $('parkingDeleteBtn').addEventListener('click', () => {
    const ids = [...state.parking.selected];
    if (!ids.length) return;
    confirmDelete('Удалить выбранные паркоместа?', `Будет удалено мест: ${ids.length}. Привязки к жильцам снимутся.`, async () => {
      const r = await API.post('/parking/bulk', { action: 'delete', ids });
      state.parking.selected.clear();
      syncParkingSelection();
      loadParking();
      if (person.detailOpen) openPerson(person.id, true);
      return { toast: `Удалено мест: ${r.deleted || 0}` };
    });
  });
  $('parkingReleaseAllBtn').addEventListener('click', () => {
    confirmDelete('Освободить все паркоместа?', 'Со всех паркомест будут сняты владельцы. Сами места и их номера останутся.', async () => {
      const r = await API.post('/parking/bulk', { action: 'release', all: true });
      state.parking.selected.clear();
      syncParkingSelection();
      loadParking();
      if (person.detailOpen) openPerson(person.id, true);
      return { toast: `Освобождено связей: ${r.released || 0}` };
    }, { ok: 'Освободить всё' });
  });
  await loadParking();
}

async function loadParking() {
  const p = state.parking;
  const body = $('parkingBody');
  if (!body) return;
  body.innerHTML = '<tr><td colspan="8" class="text-center py-4 text-muted-2">Загрузка…</td></tr>';
  try {
    const d = await API.get(`/parking?q=${encodeURIComponent(p.q)}&page=${p.page}&size=${p.size}`);
    p.rows = d.rows || [];
    if (!d.rows.length) {
      body.innerHTML = '<tr><td colspan="8" class="empty-state"><i class="bi bi-p-square"></i>Паркомест не найдено</td></tr>';
    } else {
      body.innerHTML = d.rows.map((g) => `
        <tr data-id="${g.garageid}" data-num="${esc(g.number)}">
          <td><input type="checkbox" class="form-check-input parking-check" value="${g.garageid}" ${state.parking.selected.has(Number(g.garageid)) ? 'checked' : ''}></td>
          <td class="fw-semibold">№ ${esc(g.number)}</td>
          <td class="small text-muted-2">${g.line ? esc(g.line) : '—'}</td>
          <td class="small">${(g.owners && g.owners.length) ? g.owners.map((o) => `<a href="#" data-owner="${o.peopleid}" class="text-decoration-none">${esc(fio(o.lname, o.fname, o.sname))}</a>`).join(', ') : '<span class="text-muted-2">свободно</span>'}</td>
          <td class="small">${g.square ? Number(g.square).toLocaleString('ru-RU') : '—'}</td>
          <td>${parkingStateBadge(g.state)}</td>
          <td class="small text-muted-2 text-truncate" style="max-width:260px" title="${esc(g.descript || '')}">${esc(g.descript || '—')}</td>
          <td class="text-end text-nowrap">
            <button class="btn btn-sm btn-ghost" data-action="owners" title="Владельцы: прикрепить или открепить жильца"><i class="bi bi-people"></i></button>
            <button class="btn btn-sm btn-ghost" data-action="edit" title="Изменить"><i class="bi bi-pencil"></i></button>
            <button class="btn btn-sm btn-ghost text-danger" data-action="delete" title="Удалить"><i class="bi bi-trash"></i></button>
          </td>
        </tr>`).join('');
    }
    $('parkingPager').innerHTML = pagerHtml(d.page, d.total, d.size, { sizes: PAGE_SIZES });
    bindPager($('parkingPager'), (page) => { p.page = page; loadParking(); }, (size) => { p.size = size; prefs.set('parking.size', size); p.page = 1; loadParking(); });
    body.querySelectorAll('[data-owner]').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        openPerson(Number(a.getAttribute('data-owner')));
      });
    });
    syncParkingSelection();
  } catch (e) {
    body.innerHTML = `<tr><td colspan="8" class="text-danger p-3">${esc(e.message)}</td></tr>`;
  }
}

function openParkingForm(id, opts) {
  const f = $('parkingForm');
  if (!f) return;
  parkingFormCtx.peopleid = (opts && opts.peopleid) || 0;
  f.reset();
  $('parkingid').value = '';
  $('parkingFormTitle').textContent = id ? 'Паркоместо' : 'Новое паркоместо';
  $('park-line').value = '0';
  $('park-state').value = '0';
  if (id) {
    API.get('/parking/' + id).then((d) => {
      const g = d.garage;
      $('parkingid').value = g.garageid;
      $('park-number').value = g.number || '';
      $('park-line').value = g.line || 0;
      $('park-square').value = g.square ? String(g.square).replace('.', ',') : '';
      $('park-state').value = String(g.state || 0);
      $('park-descript').value = g.descript || '';
    }).catch((e) => toast(e.message, true));
  }
  modal('parkingForm').show();
}

function openParkingLink(mode, id) {
  parkingLink.mode = mode;
  parkingLink.garageId = mode === 'garage' ? id : 0;
  parkingLink.peopleId = mode === 'people' ? id : 0;
  parkingLink.search = '';
  $('parkLinkSearch').value = '';
  $('parkLinkSearch').placeholder = mode === 'garage' ? 'Найти жильца: ФИО, телефон, адрес' : 'Найти паркоместо: номер или владелец';
  modal('parkingLink').show();
  setTimeout(() => $('parkLinkSearch').focus(), 300);
  loadParkingLink();
}

async function loadParkingLink() {
  const host = $('parkLinkList');
  if (!host) return;
  host.innerHTML = '<div class="text-muted-2 small p-2">Загрузка…</div>';
  try {
    if (parkingLink.mode === 'garage') {
      const d = await API.get('/parking/' + parkingLink.garageId);
      $('parkLinkTitle').textContent = 'Паркоместо № ' + d.garage.number + (d.garage.line ? ' (линия ' + d.garage.line + ')' : '');
      $('parkLinkHint').textContent = 'Владельцы паркоместа: прикрепите жильца или открепите лишнего.';
      let html = '<div class="small text-muted-2 mb-2">Прикреплены:</div>';
      html += d.owners.length
        ? d.owners.map((o) => `
          <div class="d-flex align-items-center gap-2 p-2 border rounded mb-2">
            <div class="small flex-grow-1">${esc(fio(o.lname, o.fname, o.sname))} <span class="text-muted-2">ID ${o.peopleid}</span></div>
            <button type="button" class="btn btn-sm btn-ghost" data-pl-transfer-people="${o.peopleid}" data-pl-garage-num="${esc(d.garage.number)}" data-pl-name="${esc(fio(o.lname, o.fname, o.sname))}" title="Передать другому жильцу"><i class="bi bi-arrow-left-right"></i></button>
            <button type="button" class="btn btn-sm btn-ghost text-danger" data-pl-unlink-people="${o.peopleid}" title="Открепить"><i class="bi bi-x-lg"></i></button>
          </div>`).join('')
        : '<div class="text-muted-2 small mb-3">Пока никто не прикреплён</div>';
      if (parkingLink.search) {
        const s = await API.get('/people?q=' + encodeURIComponent(parkingLink.search) + '&page=1&size=10');
        const linked = new Set(d.owners.map((o) => o.peopleid));
        const found = (s.rows || []).filter((r) => !linked.has(r.peopleid));
        html += '<div class="small text-muted-2 mt-3 mb-2">Найдены жильцы:</div>';
        html += found.length
          ? found.map((r) => `
            <div class="d-flex align-items-center gap-2 p-2 border rounded mb-2">
              <div class="small flex-grow-1"><span class="fw-semibold">${esc(fio(r.lname, r.fname, r.sname))}</span> <span class="text-muted-2">ID ${r.peopleid}${r.address ? ' · ' + esc(r.address) : ''}</span></div>
              <button type="button" class="btn btn-sm btn-brand" data-pl-link-people="${r.peopleid}">Прикрепить</button>
            </div>`).join('')
          : '<div class="text-muted-2 small mb-3">Никого не найдено</div>';
      }
      host.innerHTML = html;
    } else {
      const pid = parkingLink.peopleId;
      const d = await API.get('/people/' + pid);
      $('parkLinkTitle').textContent = 'Паркоместа: ' + (fio(d.person.lname, d.person.fname, d.person.sname) || ('ID ' + pid));
      $('parkLinkHint').textContent = 'Прикрепите паркоместо к жильцу или открепите лишнее.';
      const own = await API.get(`/people/${pid}/parking?page=1&size=100`);
      let html = '<div class="small text-muted-2 mb-2">Прикреплены:</div>';
      html += own.rows.length
        ? own.rows.map((g) => `
          <div class="d-flex align-items-center gap-2 p-2 border rounded mb-2">
            <div class="small flex-grow-1"><span class="fw-semibold">№ ${esc(g.number)}</span>${g.line ? ' <span class="text-muted-2">линия ' + esc(g.line) + '</span>' : ''}${g.descript ? ' <span class="text-muted-2">· ' + esc(g.descript) + '</span>' : ''}</div>
            <button type="button" class="btn btn-sm btn-ghost text-danger" data-pl-unlink-garage="${g.garageid}" title="Открепить"><i class="bi bi-x-lg"></i></button>
          </div>`).join('')
        : '<div class="text-muted-2 small mb-3">Паркомест пока нет</div>';
      if (parkingLink.search) {
        const s = await API.get('/parking?q=' + encodeURIComponent(parkingLink.search) + '&page=1&size=10');
        const linked = new Set(own.rows.map((g) => g.garageid));
        const found = (s.rows || []).filter((g) => !linked.has(g.garageid));
        html += '<div class="small text-muted-2 mt-3 mb-2">Найдены паркоместа:</div>';
        html += found.length
          ? found.map((g) => `
            <div class="d-flex align-items-center gap-2 p-2 border rounded mb-2">
              <div class="small flex-grow-1"><span class="fw-semibold">№ ${esc(g.number)}</span>${g.line ? ' <span class="text-muted-2">линия ' + esc(g.line) + '</span>' : ''} <span class="text-muted-2">${(g.owners && g.owners.length) ? '— ' + esc(g.owners.map((o) => fio(o.lname, o.fname, o.sname)).join(', ')) : '— свободно'}</span></div>
              <button type="button" class="btn btn-sm btn-brand" data-pl-link-garage="${g.garageid}">Прикрепить</button>
            </div>`).join('')
          : '<div class="text-muted-2 small mb-3">Ничего не найдено</div>';
      }
      host.innerHTML = html;
    }
  } catch (e) {
    host.innerHTML = `<div class="text-danger small p-2">${esc(e.message)}</div>`;
  }
}

async function refreshPersonCounts() {
  try {
    const d = await API.get('/people/' + person.id);
    document.querySelectorAll('#personTabs [data-tab-count]').forEach((el) => {
      const k = el.getAttribute('data-tab-count');
      if (d.counts && d.counts[k] !== undefined) el.textContent = d.counts[k];
    });
  } catch (e) { /* не критично */ }
}

$('parkingForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('parkingid').value;
  const payload = {
    NUMBER: $('park-number').value.trim(),
    LINE: $('park-line').value.trim() || 0,
    SQUARE: $('park-square').value.trim(),
    STATE: Number($('park-state').value || 0),
    DESCRIPT: $('park-descript').value.trim()
  };
  if (!id && parkingFormCtx.peopleid) payload.PEOPLEID = parkingFormCtx.peopleid;
  if (!payload.NUMBER) return toast('Укажите номер паркоместа', true);
  const btn = $('parkingSaveBtn');
  btn.disabled = true;
  try {
    if (id) await API.put('/parking/' + id, payload);
    else await API.post('/parking', payload);
    modal('parkingForm').hide();
    toast(id ? 'Сохранено' : 'Паркоместо добавлено');
    if (person.detailOpen) openPerson(person.id, true);
    if (state.route === 'parking') loadParking();
  } catch (ex) {
    toast(ex.message, true);
  } finally {
    btn.disabled = false;
  }
});

$('parkLinkSearch').addEventListener('input', () => {
  clearTimeout(parkingLink.timer);
  parkingLink.timer = setTimeout(() => {
    parkingLink.search = $('parkLinkSearch').value.trim();
    loadParkingLink();
  }, 250);
});

$('parkLinkList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  try {
    if (btn.hasAttribute('data-pl-link-people')) {
      await API.post('/parking/' + parkingLink.garageId + '/attach', { PEOPLEID: Number(btn.getAttribute('data-pl-link-people')) });
    } else if (btn.hasAttribute('data-pl-unlink-people')) {
      await API.del('/parking/' + parkingLink.garageId + '/attach/' + btn.getAttribute('data-pl-unlink-people'));
    } else if (btn.hasAttribute('data-pl-transfer-people')) {
      const gid = parkingLink.garageId;
      const fromId = Number(btn.getAttribute('data-pl-transfer-people'));
      const gnum = btn.getAttribute('data-pl-garage-num');
      const oname = btn.getAttribute('data-pl-name');
      modal('parkingLink').hide();
      openParkingTransfer(gid, fromId, gnum, oname);
      return;
    } else if (btn.hasAttribute('data-pl-link-garage')) {
      await API.post('/people/' + parkingLink.peopleId + '/parking', { GARAGEID: Number(btn.getAttribute('data-pl-link-garage')) });
    } else if (btn.hasAttribute('data-pl-unlink-garage')) {
      await API.del('/people/' + parkingLink.peopleId + '/parking/' + btn.getAttribute('data-pl-unlink-garage'));
    } else {
      return;
    }
    toast('Готово');
    loadParkingLink();
    if (person.detailOpen) { refreshPersonCounts(); if (person.tab === 'parking') loadPersonTab(); }
    if (state.route === 'parking') loadParking();
  } catch (ex) {
    toast(ex.message, true);
  }
});

/* ---------- Передача паркоместа другому жильцу ---------- */
function openParkingTransfer(garageId, fromPeopleId, garageNumber, ownerName) {
  parkingTransfer.garageId = garageId;
  parkingTransfer.fromPeopleId = fromPeopleId;
  parkingTransfer.toPeopleId = 0;
  $('ptInfo').innerHTML = `Паркоместо № <b>${esc(garageNumber || '')}</b> — сейчас у ${esc(ownerName || 'жильца')}`;
  $('ptSearch').value = '';
  $('ptResults').innerHTML = '<div class="text-muted-2 small">Начните вводить ФИО, адрес или пульт</div>';
  $('ptSubmit').disabled = true;
  modal('parkingTransfer').show();
  setTimeout(() => $('ptSearch').focus(), 300);
  searchParkingTransferPeople('');
}

async function searchParkingTransferPeople(q) {
  const host = $('ptResults');
  host.innerHTML = '<div class="text-muted-2 small">Поиск…</div>';
  try {
    const d = await API.get('/people?q=' + encodeURIComponent(q) + '&page=1&size=12');
    const rows = (d.rows || []).filter((r) => r.peopleid !== parkingTransfer.fromPeopleId);
    if (!rows.length) { host.innerHTML = '<div class="text-muted-2 small">Никого не найдено</div>'; return; }
    host.innerHTML = rows.map((r) => `
      <label class="d-flex align-items-start gap-2 p-2 border rounded mb-2" style="cursor:pointer">
        <input type="radio" class="form-check-input mt-1" name="ptPerson" value="${r.peopleid}">
        <span class="small">
          <span class="fw-semibold">${esc(fio(r.lname, r.fname, r.sname) || 'Без имени')}</span>
          <span class="text-muted-2">— ${esc(r.address || 'адрес не указан')}</span>
        </span>
      </label>`).join('');
    host.querySelectorAll('input[name="ptPerson"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        parkingTransfer.toPeopleId = Number(radio.value);
        $('ptSubmit').disabled = false;
      });
    });
  } catch (e) {
    host.innerHTML = `<div class="text-danger small">${esc(e.message)}</div>`;
  }
}

$('ptSearch').addEventListener('input', () => {
  clearTimeout(parkingTransfer.timer);
  parkingTransfer.timer = setTimeout(() => searchParkingTransferPeople($('ptSearch').value.trim()), 250);
});

$('ptSubmit').addEventListener('click', async () => {
  if (!parkingTransfer.toPeopleId) return;
  const btn = $('ptSubmit');
  try {
    btn.disabled = true;
    await API.post('/parking/' + parkingTransfer.garageId + '/transfer', { FROM_PEOPLEID: parkingTransfer.fromPeopleId, TO_PEOPLEID: parkingTransfer.toPeopleId });
    modal('parkingTransfer').hide();
    toast('Паркоместо передано');
    if (person.detailOpen) openPerson(person.id, true);
    if (state.route === 'parking') loadParking();
  } catch (ex) {
    toast(ex.message, true);
    btn.disabled = false;
  }
});

/* ---------- Карты ---------- */
  async function renderCards() {
    const view = $('view');
    view.innerHTML = `
      <div class="card-soft">
        <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
          <div class="input-group" style="max-width: 340px">
            <span class="input-group-text bg-white"><i class="bi bi-search"></i></span>
            <input class="form-control" id="cardsSearch" placeholder="Номер карты или фамилия" value="${esc(state.cards.q)}">
          </div>
          <select class="form-select" id="cardsStatus" style="max-width:190px">
            <option value="">Все статусы</option>
            <option value="1">Только активные</option>
            <option value="0">Только заблокированные</option>
          </select>
          <div class="ms-auto">
            <button class="btn btn-brand" id="cardAddBtn"><i class="bi bi-plus-lg me-1"></i>Добавить</button>
          </div>
        </div>
        <div class="table-responsive">
          <table data-colw="cards" class="table table-clean align-middle">
            <thead>
              <tr><th>№ карты</th><th>Владелец</th><th style="width:90px">Пульт</th><th>Профиль</th><th>Статус</th><th>Открыта</th><th>Закрыта</th><th style="width:160px"></th></tr>
            </thead>
            <tbody id="cardsBody"></tbody>
          </table>
        </div>
        <div id="cardsPager"></div>
      </div>`;

    $('cardsSearch').addEventListener('input', debounce((e) => {
      state.cards.q = e.target.value.trim();
      state.cards.page = 1;
      loadCards();
    }, 300));

    $('cardsStatus').value = state.cards.status;
    $('cardsStatus').addEventListener('change', (e) => {
      state.cards.status = e.target.value;
      state.cards.page = 1;
      loadCards();
    });

    $('cardAddBtn').addEventListener('click', () => openCardForm(null));

    $('cardsBody').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      const row = e.target.closest('tr[data-id]');
      if (!row || !btn) return;
      const id = Number(row.getAttribute('data-id'));
      if (btn.getAttribute('data-action') === 'transfer') {
        const owner = row.querySelectorAll('td')[1] ? row.querySelectorAll('td')[1].textContent.trim() : '';
        return openCardTransfer(id, row.getAttribute('data-num'), owner || 'жильце');
      }
      if (btn.getAttribute('data-action') === 'edit') return openCardForm(id);
      if (btn.getAttribute('data-action') === 'delete') return confirmDelete('Удалить карту?', 'Карта № ' + fmtNum(row.getAttribute('data-num')) + ' будет удалена.', async () => {
        await API.del('/cards/' + id);
        loadCards();
      });
    });

    await loadCards();
  }

  async function loadCards() {
    const p = state.cards;
    const body = $('cardsBody');
    if (!body) return;
    body.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-muted-2">Загрузка…</td></tr>';
    try {
      const d = await API.get(`/cards?q=${encodeURIComponent(p.q)}&status=${p.status}&page=${p.page}&size=${p.size}`);
      if (!d.rows.length) {
        body.innerHTML = `<tr><td colspan="8" class="empty-state"><i class="bi bi-credit-card"></i>Карт не найдено</td></tr>`;
      } else {
        body.innerHTML = d.rows.map((r) => `
          <tr data-id="${r.cardsid}" data-num="${r.cardnum}">
            <td class="fw-semibold">${fmtNum(r.cardnum)}</td>
            <td class="small">${esc(fio(r.lname, r.fname, r.sname) || '—')}</td>
            <td class="fw-semibold">${esc(r.comments || '—')}</td>
            <td class="small">${r.profile_name ? `<span class="badge badge-soft">${esc(r.profile_name)}</span>` : '—'}</td>
            <td>${r.actived ? '<span class="badge badge-ok">активна</span>' : '<span class="badge badge-off">блок</span>'}</td>
            <td class="small text-muted-2">${fmtDate(r.opendate)}</td>
            <td class="small text-muted-2">${fmtDate(r.closedate)}</td>
            <td class="text-end text-nowrap">
              <button class="btn btn-sm btn-ghost" data-action="transfer" title="Передать другому жильцу"><i class="bi bi-arrow-left-right"></i></button>
              <button class="btn btn-sm btn-ghost" data-action="edit" title="Изменить"><i class="bi bi-pencil"></i></button>
              <button class="btn btn-sm btn-ghost text-danger" data-action="delete" title="Удалить"><i class="bi bi-trash"></i></button>
            </td>
          </tr>`).join('');
      }
      $('cardsPager').innerHTML = pagerHtml(d.page, d.total, d.size, { sizes: PAGE_SIZES });
      bindPager($('cardsPager'), (page) => { p.page = page; loadCards(); }, (size) => {
        p.size = size;
        prefs.set('cards.size', size);
        p.page = 1;
        loadCards();
      });
    } catch (e) {
      body.innerHTML = `<tr><td colspan="8" class="text-danger p-3">${esc(e.message)}</td></tr>`;
    }
  }

  /* --- Передача карты другому жильцу ---------------------------------------- */
  const transferCtx = { cardId: null, selected: null, timer: null };

  function openCardTransfer(cardId, cardnum, ownerName) {
    transferCtx.cardId = cardId;
    transferCtx.selected = null;
    $('ctTransferInfo').innerHTML = `Карта № <b>${esc(fmtNum(cardnum))}</b> — сейчас у ${esc(ownerName || 'жильца')}`;
    $('ctSearch').value = '';
    $('ctResults').innerHTML = '<div class="text-muted-2 small">Начните вводить ФИО, адрес или пульт</div>';
    $('ctSubmit').disabled = true;
    modal('cardTransfer').show();
    setTimeout(() => $('ctSearch').focus(), 300);
    searchTransferPeople('');
  }

  async function searchTransferPeople(q) {
    const host = $('ctResults');
    host.innerHTML = '<div class="text-muted-2 small">Поиск…</div>';
    try {
      const d = await API.get('/people?q=' + encodeURIComponent(q) + '&page=1&size=12');
      const rows = d.rows.filter((r) => r.peopleid !== person.id);
      if (!rows.length) {
        host.innerHTML = '<div class="text-muted-2 small">Никого не найдено</div>';
        return;
      }
      host.innerHTML = rows.map((r) => `
        <label class="ct-item d-flex align-items-start gap-2 p-2 border rounded mb-2" style="cursor:pointer">
          <input type="radio" class="form-check-input mt-1" name="ctPerson" value="${r.peopleid}">
          <span class="small">
            <span class="fw-semibold">${esc(fio(r.lname, r.fname, r.sname) || 'Без имени')}</span>
            <span class="text-muted-2">— ${esc(r.address || 'адрес не указан')}${r.cards_cnt ? ', карт ' + r.cards_cnt : ''}</span>
          </span>
        </label>`).join('');
      host.querySelectorAll('input[name="ctPerson"]').forEach((radio) => {
        radio.addEventListener('change', () => {
          transferCtx.selected = Number(radio.value);
          $('ctSubmit').disabled = false;
        });
      });
    } catch (e) {
      host.innerHTML = `<div class="text-danger small">${esc(e.message)}</div>`;
    }
  }

  $('ctSearch').addEventListener('input', () => {
    clearTimeout(transferCtx.timer);
    transferCtx.timer = setTimeout(() => searchTransferPeople($('ctSearch').value.trim()), 250);
  });

  $('ctSubmit').addEventListener('click', async () => {
    if (!transferCtx.selected) return;
    const btn = $('ctSubmit');
    try {
      btn.disabled = true;
      const d = await API.post('/cards/' + transferCtx.cardId + '/transfer', { PEOPLEID: transferCtx.selected });
      modal('cardTransfer').hide();
      toast('Карта № ' + fmtNum(d.cardnum) + ' передана другому жильцу');
      if (person.detailOpen) openPerson(person.id, true);
      if (state.route === 'cards') loadCards();
    } catch (e) {
      toast(e.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  async function openCardForm(id, preset) {
    const lk = await lookups();
    fillSelect($('cf-profileid'), lk.profiles, 'profileid', 'name');
    $('cardForm').reset();
    $('cf-cardsid').value = '';
    $('cf-peopleid').value = '';
    $('cf-person').value = '';
    $('cf-personHint').textContent = 'Не выбран';
    $('cf-actived').value = '1';
    $('cardFormTitle').textContent = id ? 'Редактирование карты' : 'Новая карта';

    if (preset && preset.peopleid) {
      setPicker('card', preset.peopleid, preset.name || ('ID ' + preset.peopleid));
      if (preset.profileid) $('cf-profileid').value = String(preset.profileid);
    }

    if (id) {
      try {
        const card = await cardById(id);
        if (!card) return toast('Карта не найдена', true);
        $('cf-cardsid').value = card.cardsid;
        $('cf-cardnum').value = card.cardnum;
        $('cf-profileid').value = card.profileid || '';
        $('cf-actived').value = String(card.actived ? 1 : 0);
        $('cf-cardtype').value = card.cardtype || 0;
        $('cf-comments').value = card.comments || '';
        $('cf-opendate').value = toDateInput(card.opendate);
        $('cf-closedate').value = toDateInput(card.closedate);
        if (card.peopleid) setPicker('card', card.peopleid, fio(card.lname, card.fname, card.sname));
      } catch (e) { return toast(e.message, true); }
    }
    modal('card').show();
  }

  async function cardById(id) {
    const d = await API.get('/cards/' + id);
    return d.card;
  }

  function toDateInput(v) {
    if (!v) return '';
    const d = new Date(v);
    if (isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  $('cardForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('cf-cardsid').value;
    const payload = {
      CARDNUM: $('cf-cardnum').value.trim(),
      PEOPLEID: $('cf-peopleid').value || null,
      PROFILEID: $('cf-profileid').value || null,
      ACTIVED: Number($('cf-actived').value),
      CARDTYPE: Number($('cf-cardtype').value || 0),
      COMMENTS: $('cf-comments').value.trim(),
      OPENDATE: $('cf-opendate').value || null,
      CLOSEDATE: $('cf-closedate').value || null
    };
    if (!payload.CARDNUM) return toast('Укажите номер карты', true);
    const btn = $('cardSaveBtn');
    btn.disabled = true;
    try {
      if (id) await API.put('/cards/' + id, payload);
      else await API.post('/cards', payload);
      modal('card').hide();
      toast(id ? 'Сохранено' : 'Карта добавлена');
      if (person.detailOpen) openPerson(person.id, true);
      if (state.route === 'cards') loadCards();
    } catch (ex) {
      toast(ex.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------- Машины ---------- */
  async function renderCars() {
    const view = $('view');
    view.innerHTML = `
      <div class="card-soft">
        <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
          <div class="input-group" style="max-width: 380px">
            <span class="input-group-text bg-white"><i class="bi bi-search"></i></span>
            <input class="form-control" id="carsSearch" placeholder="Госномер, марка, модель или владелец" value="${esc(state.cars.q)}">
          </div>
          <div class="ms-auto d-flex gap-2">
            <button class="btn btn-ghost" id="carsMergeBtn" disabled title="Выберите две машины и более">
              <i class="bi bi-intersect me-1"></i>Склеить выбранные
              <span class="badge badge-soft ms-1" id="carsMergeCount">0</span>
            </button>
            <button class="btn btn-brand" id="carAddBtn"><i class="bi bi-plus-lg me-1"></i>Добавить</button>
          </div>
        </div>
        <div class="table-responsive">
          <table data-colw="cars" class="table table-clean align-middle">
            <thead>
              <tr>
                <th style="width:36px"><input type="checkbox" class="form-check-input" id="carsSelectAll" title="Выбрать всех на странице"></th>
                <th style="width:70px">ID</th>
                <th class="clickable" data-sort="statenum">Госномер</th>
                <th class="clickable" data-sort="brand">Марка</th>
                <th class="clickable" data-sort="model">Модель</th>
                <th>Владелец</th>
                <th style="width:110px"></th>
              </tr>
            </thead>
            <tbody id="carsBody"></tbody>
          </table>
        </div>
        <div id="carsPager"></div>
      </div>`;

    $('carsSearch').addEventListener('input', debounce((e) => {
      state.cars.q = e.target.value.trim();
      state.cars.page = 1;
      loadCars();
    }, 300));

    $('carAddBtn').addEventListener('click', () => openCarForm(null));

    view.querySelectorAll('[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (state.cars.sort === key) state.cars.dir = state.cars.dir === 'asc' ? 'desc' : 'asc';
        else { state.cars.sort = key; state.cars.dir = 'asc'; }
        loadCars();
      });
    });

    $('carsBody').addEventListener('click', (e) => {
      if (e.target.closest('input[type="checkbox"]')) return;
      const btn = e.target.closest('[data-action]');
      const row = e.target.closest('tr[data-id]');
      if (!row || !btn) return;
      const id = Number(row.getAttribute('data-id'));
      if (btn.getAttribute('data-action') === 'edit') return openCarForm(id);
      if (btn.getAttribute('data-action') === 'delete') return confirmDelete('Удалить машину?', 'Госномер ' + row.getAttribute('data-num') + ' будет удалён вместе со связями.', async () => {
        await API.del('/cars/' + id);
        loadCars();
      });
    });

    const carsMergeBtn = $('carsMergeBtn');
    const syncCarsSelection = () => syncCarSelection();
    $('carsSelectAll').addEventListener('change', (e) => {
      const on = e.target.checked;
      document.querySelectorAll('#carsBody .car-check').forEach((cb) => {
        cb.checked = on;
        const id = Number(cb.value);
        if (on) state.cars.selected.add(id);
        else state.cars.selected.delete(id);
      });
      syncCarsSelection();
    });
    $('carsBody').addEventListener('change', (e) => {
      const cb = e.target.closest('.car-check');
      if (!cb) return;
      const id = Number(cb.value);
      if (cb.checked) state.cars.selected.add(id);
      else state.cars.selected.delete(id);
      syncCarsSelection();
    });
    carsMergeBtn.addEventListener('click', () => openCarMergeModal());
    syncCarsSelection();

    await loadCars();
  }

  function syncCarSelection() {
    const btn = $('carsMergeBtn');
    const cnt = $('carsMergeCount');
    if (!btn || !cnt) return;
    btn.disabled = state.cars.selected.size < 2;
    cnt.textContent = String(state.cars.selected.size);
  }

  function openCarMergeModal() {
    const ids = [...state.cars.selected];
    const rows = state.cars.rows.filter((r) => ids.includes(r.carid));
    if (rows.length < 2) return toast('Выберите хотя бы две машины', true);

    const sorted = rows.slice().sort((a, b) => (b.owners_cnt - a.owners_cnt) || (a.carid - b.carid));
    $('carMergeList').innerHTML = sorted.map((r, i) => `
      <label class="d-flex align-items-start gap-2 p-2 border rounded mb-2" style="cursor:pointer">
        <input type="radio" class="form-check-input mt-1" name="carMergeKeep" value="${r.carid}" ${i === 0 ? 'checked' : ''}>
        <span class="small">
          <span class="fw-semibold">${esc(r.statenum || 'без номера')}</span>
          <span class="text-muted-2">— ${esc([r.brand, r.model].filter(Boolean).join(' ') || 'модель не указана')}, ID ${r.carid}, владельцев ${r.owners_cnt}</span>
        </span>
      </label>`).join('');
    $('carMergeHint').textContent = 'Остальные записи будут удалены, все владельцы переедут на выбранную.';
    modal('carMerge').show();
  }

  async function loadCars() {
    const p = state.cars;
    const body = $('carsBody');
    if (!body) return;
    body.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-muted-2">Загрузка…</td></tr>';
    try {
      const d = await API.get(`/cars?q=${encodeURIComponent(p.q)}&page=${p.page}&size=${p.size}&sort=${p.sort || 'carid'}&dir=${p.dir || 'desc'}`);
      p.rows = d.rows;
      if (!d.rows.length) {
        body.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="bi bi-car-front"></i>Машин не найдено</td></tr>`;
      } else {
        body.innerHTML = d.rows.map((r) => `
          <tr data-id="${r.carid}" data-num="${esc(r.statenum || '')}">
            <td><input type="checkbox" class="form-check-input car-check" value="${r.carid}" ${state.cars.selected.has(r.carid) ? 'checked' : ''}></td>
            <td class="text-muted-2">${r.carid}</td>
            <td class="fw-semibold">${esc(r.statenum || '—')}</td>
            <td class="small">${esc(r.brand || '—')}</td>
            <td class="small">${esc(r.model || '—')}</td>
            <td class="small">${r.owner_id ? esc(fio(r.owner_lname, r.owner_fname, r.owner_sname)) : '<span class="text-muted-2">без владельца</span>'}</td>
            <td class="text-end">
              <button class="btn btn-sm btn-ghost" data-action="edit" title="Изменить"><i class="bi bi-pencil"></i></button>
              <button class="btn btn-sm btn-ghost text-danger" data-action="delete" title="Удалить"><i class="bi bi-trash"></i></button>
            </td>
          </tr>`).join('');
      }
      $('carsPager').innerHTML = pagerHtml(d.page, d.total, d.size, { sizes: PAGE_SIZES });
      bindPager($('carsPager'), (page) => { p.page = page; loadCars(); }, (size) => {
        p.size = size;
        prefs.set('cars.size', size);
        p.page = 1;
        loadCars();
      });
    } catch (e) {
      body.innerHTML = `<tr><td colspan="7" class="text-danger p-3">${esc(e.message)}</td></tr>`;
    }
  }

  async function openCarForm(id, preset) {
    const lk = await lookups();
    fillSelect($('carf-brand'), lk.brands, 'brandid', 'brand');
    fillModels($('carf-model'), null, null);
    fillSelect($('carf-color'), lk.colors, 'colorid', 'color');

    $('carForm').reset();
    $('carf-carid').value = '';
    $('carf-peopleid').value = '';
    $('carf-person').value = '';
    $('carf-personHint').textContent = 'Не выбран';
    $('carFormTitle').textContent = id ? 'Редактирование машины' : 'Новая машина';

    if (preset && preset.peopleid) {
      setPicker('car', preset.peopleid, preset.name || ('ID ' + preset.peopleid));
    }

    if (id) {
      try {
        const d = await API.get('/cars/' + id);
        const c = d.car;
        $('carf-carid').value = c.carid;
        $('carf-statenum').value = c.statenum || '';
        $('carf-brand').value = c.brandid || '';
        fillModels($('carf-model'), c.brandid, c.modelid);
        $('carf-color').value = c.colorid || '';
        const owner = d.owners[0];
        if (owner) setPicker('car', owner.peopleid, fio(owner.lname, owner.fname, owner.sname));
      } catch (e) { return toast(e.message, true); }
    }
    modal('car').show();
  }

  $('carf-brand').addEventListener('change', (e) => fillModels($('carf-model'), e.target.value, null));

  $('carForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('carf-carid').value;
    const payload = {
      STATENUM: $('carf-statenum').value.trim(),
      MODELID: $('carf-model').value || null,
      COLORID: $('carf-color').value || null,
      OWNER_PEOPLEID: $('carf-peopleid').value || null
    };
    if (!payload.STATENUM) return toast('Укажите госномер', true);
    const btn = $('carSaveBtn');
    btn.disabled = true;
    try {
      if (id) await API.put('/cars/' + id, payload);
      else await API.post('/cars', payload);
      modal('car').hide();
      toast(id ? 'Сохранено' : 'Машина добавлена');
      if (person.detailOpen) openPerson(person.id, true);
      if (state.route === 'cars') loadCars();
      if (state.route === 'overview') renderOverview();
    } catch (ex) {
      toast(ex.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------- Выбор человека (общий для карты и машины) ------------------------ */
  const picker = {
    card: { input: 'cf-person', list: 'cf-personList', hidden: 'cf-peopleid', hint: 'cf-personHint' },
    car: { input: 'carf-person', list: 'carf-personList', hidden: 'carf-peopleid', hint: 'carf-personHint' }
  };

  function setPicker(kind, peopleid, label) {
    const p = picker[kind];
    $(p.hidden).value = peopleid || '';
    $(p.input).value = label || '';
    $(p.hint).textContent = peopleid ? 'Выбран: ' + label : 'Не выбран';
  }

  const searchPersons = debounce(async (kind, q) => {
    const p = picker[kind];
    const list = $(p.list);
    if (!q) { list.classList.add('d-none'); return; }
    try {
      const d = await API.get(`/people?q=${encodeURIComponent(q)}&page=1&size=8`);
      list.innerHTML = d.rows.length
        ? d.rows.map((r) => `
            <div class="picker-item" data-pick="${r.peopleid}" data-label="${esc(fio(r.lname, r.fname, r.sname))}">
              ${esc(fio(r.lname, r.fname, r.sname))}
              <span class="text-muted-2 small">· ID ${r.peopleid}${r.dep_name ? ' · ' + esc(r.dep_name) : ''}</span>
            </div>`).join('')
        : '<div class="picker-item text-muted-2">Никого не найдено</div>';
      list.classList.remove('d-none');
    } catch (e) { /* ignore */ }
  }, 250);

  Object.keys(picker).forEach((kind) => {
    const p = picker[kind];
    const input = $(p.input);
    const list = $(p.list);

    input.addEventListener('input', (e) => {
      $(p.hidden).value = '';
      $(p.hint).textContent = 'Не выбран';
      searchPersons(kind, e.target.value.trim());
    });
    input.addEventListener('focus', (e) => {
      if (e.target.value.trim()) searchPersons(kind, e.target.value.trim());
    });
    list.addEventListener('click', (e) => {
      const item = e.target.closest('[data-pick]');
      if (!item) return;
      setPicker(kind, item.getAttribute('data-pick'), item.getAttribute('data-label'));
      list.classList.add('d-none');
    });
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.picker-wrap')) {
      Object.values(picker).forEach((p) => $(p.list).classList.add('d-none'));
    }
  });

  /* ---------- Отделы ---------- */
  const depsState = { rows: [], page: 1, size: 15 };
  const profilesState = { rows: [], page: 1, size: 15 };
  const convsState = { rows: [], page: 1, size: 15 };
  const contrsState = { rows: [], page: 1, size: 15 };

  function slicePage(rows, page, size) {
    const total = rows.length;
    const from = (page - 1) * size;
    return { rows: rows.slice(from, from + size), total, page, size };
  }

  async function renderDeps() {
    const view = $('view');
    view.innerHTML = '<div class="text-center py-5 text-muted-2">Загрузка…</div>';
    try {
      const d = await API.get('/deps');
      depsState.rows = d.rows;
      depsState.page = 1;
      view.innerHTML = `
        <div class="card-soft">
          <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
            <div class="fw-semibold"><i class="bi bi-diagram-3 me-1"></i>Отделы</div>
            <span class="badge badge-soft">${d.rows.length}</span>
            <button class="btn btn-brand ms-auto" id="depAddBtn"><i class="bi bi-plus-lg me-1"></i>Добавить</button>
          </div>
          <div class="table-responsive">
            <table data-colw="deps" class="table table-clean align-middle mb-0">
              <thead><tr><th style="width:70px">ID</th><th>Название</th><th>Родитель</th><th>Профиль</th><th style="width:110px">Сотрудников</th><th>E-mail</th><th style="width:110px"></th></tr></thead>
              <tbody id="depsBody"></tbody>
            </table>
          </div>
          <div id="depsPager"></div>
        </div>`;
      $('depAddBtn').onclick = () => openDepForm(null);
      $('depsBody').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action]');
        const row = e.target.closest('tr[data-id]');
        if (!row || !btn) return;
        const id = Number(row.getAttribute('data-id'));
        if (btn.getAttribute('data-action') === 'edit') return openDepForm(id);
        if (btn.getAttribute('data-action') === 'delete') {
          return confirmDelete('Удалить отдел?', '«' + row.getAttribute('data-name') + '». Если в отделе есть сотрудники, удаление будет отклонено.', async () => {
            await API.del('/deps/' + id);
            renderDeps();
          });
        }
      });
      drawDeps();
    } catch (e) {
      view.innerHTML = `<div class="alert alert-danger">${esc(e.message)}</div>`;
    }
  }

  function drawDeps() {
    const p = slicePage(depsState.rows, depsState.page, depsState.size);
    $('depsBody').innerHTML = p.rows.length ? p.rows.map((r) => `
      <tr data-id="${r.depid}" data-name="${esc(r.name || '')}">
        <td class="text-muted-2">${r.depid}</td>
        <td class="fw-semibold">${esc(r.name || '—')}</td>
        <td class="small">${esc(r.parent_name || '—')}</td>
        <td class="small">${r.profile_name ? `<span class="badge badge-soft">${esc(r.profile_name)}</span>` : '—'}</td>
        <td>${r.people_cnt > 0 ? `<span class="badge badge-ok">${r.people_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
        <td class="small text-muted-2">${esc(r.email || '—')}</td>
        <td class="text-end">
          <button class="btn btn-sm btn-ghost" data-action="edit" title="Изменить"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-sm btn-ghost text-danger" data-action="delete" title="Удалить"><i class="bi bi-trash"></i></button>
        </td>
      </tr>`).join('') : '<tr><td colspan="7" class="empty-state">Отделов нет</td></tr>';
    $('depsPager').innerHTML = pagerHtml(p.page, p.total, p.size);
    bindPager($('depsPager'), (page) => { depsState.page = page; drawDeps(); });
  }

  async function openDepForm(id) {
    const lk = await lookups();
    fillSelect($('df-parentid'), lk.deps.filter((d) => String(d.depid) !== String(id || '')), 'depid', 'name', '— нет —');
    fillSelect($('df-profid'), lk.profiles, 'profileid', 'name');
    $('depForm').reset();
    $('df-depid').value = '';
    $('df-days').value = '31';
    $('df-hostelfloor').value = '-1';
    $('depFormTitle').textContent = id ? 'Редактирование отдела' : 'Новый отдел';

    if (id) {
      const d = await API.get('/deps/' + id);
      const dep = d.dep;
      $('df-depid').value = dep.depid;
      $('df-name').value = dep.name || '';
      $('df-parentid').value = dep.parentid || '';
      $('df-profid').value = dep.profid || '';
      $('df-email').value = dep.email || '';
      $('df-days').value = dep.days === null ? 31 : dep.days;
      $('df-hostelfloor').value = dep.hostelfloor === null ? -1 : dep.hostelfloor;
    }
    modal('dep').show();
  }

  $('depForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('df-depid').value;
    const payload = {
      NAME: $('df-name').value.trim(),
      PARENTID: $('df-parentid').value || null,
      PROFID: $('df-profid').value || null,
      EMAIL: $('df-email').value.trim(),
      DAYS: $('df-days').value,
      HOSTELFLOOR: $('df-hostelfloor').value
    };
    if (!payload.NAME) return toast('Укажите название', true);
    try {
      if (id) await API.put('/deps/' + id, payload); else await API.post('/deps', payload);
      modal('dep').hide();
      toast(id ? 'Сохранено' : 'Отдел добавлен');
      state.lookups = null;
      renderDeps();
    } catch (ex) { toast(ex.message, true); }
  });

  /* ---------- Профили ---------- */
  const PROFILE_TYPES = { 0: 'Обычный', 1: 'Блокировка', 2: 'Круглосуточный' };

  async function renderProfiles() {
    const view = $('view');
    view.innerHTML = '<div class="text-center py-5 text-muted-2">Загрузка…</div>';
    try {
      const d = await API.get('/profiles');
      profilesState.rows = d.rows;
      profilesState.page = 1;
      view.innerHTML = `
        <div class="card-soft">
          <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
            <div class="fw-semibold"><i class="bi bi-person-badge me-1"></i>Профили доступа</div>
            <span class="badge badge-soft">${d.rows.length}</span>
            <span class="small text-muted-2 ms-3">Профиль — это виртуальный набор временных зон контроллеров: какие считыватели и в какие часы открывает карта</span>
            <button class="btn btn-brand ms-auto" id="profileAddBtn"><i class="bi bi-plus-lg me-1"></i>Добавить</button>
          </div>
          <div class="table-responsive">
            <table data-colw="profiles" class="table table-clean align-middle mb-0">
              <thead><tr><th style="width:70px">ID</th><th>Название</th><th>Тип</th><th style="width:80px" title="Временные зоны контроллеров">Зон</th><th style="width:90px">Карт</th><th style="width:90px">Людей</th><th style="width:100px">Отделов</th><th style="width:110px"></th></tr></thead>
              <tbody id="profilesBody"></tbody>
            </table>
          </div>
          <div id="profilesPager"></div>
        </div>`;
      $('profileAddBtn').onclick = () => openProfileForm(null);
      $('profilesBody').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action]');
        const row = e.target.closest('tr[data-id]');
        if (!row || !btn) return;
        const id = Number(row.getAttribute('data-id'));
        if (btn.getAttribute('data-action') === 'edit') return openProfileForm(id);
        if (btn.getAttribute('data-action') === 'delete') {
          return confirmDelete('Удалить профиль?', '«' + row.getAttribute('data-name') + '». Если профиль используется, удаление будет отклонено.', async () => {
            await API.del('/profiles/' + id);
            renderProfiles();
          });
        }
      });
      drawProfiles();
    } catch (e) {
      view.innerHTML = `<div class="alert alert-danger">${esc(e.message)}</div>`;
    }
  }

  function drawProfiles() {
    const p = slicePage(profilesState.rows, profilesState.page, profilesState.size);
    $('profilesBody').innerHTML = p.rows.length ? p.rows.map((r) => `
      <tr data-id="${r.profileid}" data-name="${esc(r.name || '')}">
        <td class="text-muted-2">${r.profileid}</td>
        <td class="fw-semibold">${esc(r.name || '—')}</td>
        <td class="small">${esc(PROFILE_TYPES[r.prof_type] || 'Обычный')}</td>
        <td>${r.zones_cnt > 0 ? `<span class="badge badge-soft">${r.zones_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
        <td>${r.cards_cnt > 0 ? `<span class="badge badge-ok">${r.cards_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
        <td>${r.people_cnt > 0 ? `<span class="badge badge-soft">${r.people_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
        <td>${r.deps_cnt > 0 ? `<span class="badge badge-off">${r.deps_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
        <td class="text-end">
          <button class="btn btn-sm btn-ghost" data-action="edit" title="Изменить"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-sm btn-ghost text-danger" data-action="delete" title="Удалить"><i class="bi bi-trash"></i></button>
        </td>
      </tr>`).join('') : '<tr><td colspan="8" class="empty-state">Профилей нет</td></tr>';
    $('profilesPager').innerHTML = pagerHtml(p.page, p.total, p.size);
    bindPager($('profilesPager'), (page) => { profilesState.page = page; drawProfiles(); });
  }

  /* дни недели из маски ZONE.DAYS: 127 = Пн–Вс, 31 = Пн–Пт */
  function zoneDays(days) {
    const n = Number(days) || 0;
    if (n === 127) return 'Пн–Вс';
    if (n === 31) return 'Пн–Пт';
    if (!n) return '—';
    const names = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    return names.filter((_, i) => n & (1 << i)).join(', ');
  }

  /* время из имени зоны: «ПнВтСр[00:00-23:59]» -> «00:00–23:59» */
  function zoneTime(zname) {
    const m = String(zname || '').match(/\[([^\]]+)\]/);
    return m ? m[1].replace('-', '–') : '';
  }

  async function openProfileForm(id) {
    $('profileForm').reset();
    $('prf-profileid').value = '';
    $('prf-type').value = '0';
    $('profileFormTitle').textContent = id ? 'Редактирование профиля' : 'Новый профиль';
    $('profileZonesBlock').classList.add('d-none');
    if (id) {
      const d = await API.get('/profiles/' + id);
      $('prf-profileid').value = d.profile.profileid;
      $('prf-name').value = d.profile.name || '';
      $('prf-type').value = String(d.profile.prof_type || 0);

      await loadProfileZones(id);
    }
    modal('profile').show();
  }

  async function loadProfileZones(profileId) {
    const d = await API.get('/profiles/' + profileId);
    const zones = d.zones || [];
    $('profileZonesBlock').classList.remove('d-none');
    $('profileZones').innerHTML = zones.length
      ? `<div class="table-responsive"><table class="table table-clean mb-0">
           <thead><tr><th>Контроллер</th><th>Считыватель</th><th style="width:110px">Дни</th><th style="width:120px">Время</th><th style="width:46px"></th></tr></thead>
           <tbody>${zones.map((z) => `
             <tr>
               <td class="small">${esc(z.contr_name || '—')}</td>
               <td class="small">${esc(z.reader_name || '—')}</td>
               <td class="small">${esc(zoneDays(z.days))}</td>
               <td class="small text-muted-2">${esc(zoneTime(z.zname))}</td>
               <td class="text-end"><button type="button" class="btn btn-sm btn-link text-danger p-0" data-zone-del="${z.maskid}" title="Убрать зону"><i class="bi bi-x-lg"></i></button></td>
             </tr>`).join('')}</tbody>
         </table></div>`
      : '<div class="text-muted-2 small">У профиля нет временных зон</div>';

    $('profileZones').querySelectorAll('[data-zone-del]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await API.del('/profiles/' + profileId + '/zones/' + btn.getAttribute('data-zone-del'));
          toast('Зона убрана из профиля');
          await loadProfileZones(profileId);
          renderProfiles();
        } catch (ex) { toast(ex.message, true); }
      };
    });

    const av = await API.get('/profiles/' + profileId + '/zones/available');
    const sel = $('profileZoneSelect');
    sel.innerHTML = '<option value="">— выберите зону контроллера —</option>' + av.rows.map((z) => {
      const who = [z.contr_name, z.reader_name].filter(Boolean).join(' / ') || 'без контроллера';
      return `<option value="${z.schedid}">${esc(who)} — ${esc(zoneDays(z.days))} ${esc(zoneTime(z.zname))}</option>`;
    }).join('');
    $('profileZoneAddBtn').disabled = !av.rows.length;
  }

  $('profileZoneAddBtn').addEventListener('click', async () => {
    const profileId = $('prf-profileid').value;
    const schedId = $('profileZoneSelect').value;
    if (!profileId) return;
    if (!schedId) return toast('Выберите зону', true);
    try {
      await API.post('/profiles/' + profileId + '/zones', { SCHEDID: Number(schedId) });
      toast('Зона добавлена в профиль');
      await loadProfileZones(profileId);
      renderProfiles();
    } catch (ex) { toast(ex.message, true); }
  });

  $('profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('prf-profileid').value;
    const payload = { NAME: $('prf-name').value.trim(), PROF_TYPE: Number($('prf-type').value) };
    if (!payload.NAME) return toast('Укажите название', true);
    try {
      if (id) await API.put('/profiles/' + id, payload); else await API.post('/profiles', payload);
      modal('profile').hide();
      toast(id ? 'Сохранено' : 'Профиль добавлен');
      state.lookups = null;
      renderProfiles();
    } catch (ex) { toast(ex.message, true); }
  });

  /* ---------- Оборудование: конвертеры и контроллеры ---------- */
  async function renderDevices() {
    const view = $('view');
    view.innerHTML = '<div class="text-center py-5 text-muted-2">Загрузка…</div>';
    try {
      const [convs, contrs] = await Promise.all([API.get('/devices/convs'), API.get('/devices/contrs')]);
      convsState.rows = convs.rows;
      contrsState.rows = contrs.rows;
      convsState.page = 1;
      contrsState.page = 1;

      view.innerHTML = `
        <div class="card-soft mb-4">
          <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
            <div class="fw-semibold"><i class="bi bi-hdd-stack me-1"></i>Конвертеры</div>
            <span class="badge badge-soft">${convs.rows.length}</span>
            <span class="small text-muted-2 ms-auto">Нажмите на конвертер — покажем его контроллеры. Регистрируются сервером</span>
          </div>
          <div class="table-responsive">
            <table data-colw="convs" class="table table-clean align-middle mb-0">
              <thead><tr><th style="width:70px">ID</th><th style="width:80px">№</th><th>Название</th><th>Host</th><th>Прошивка</th><th style="width:110px" title="Режим конвертера (FMODE)">Режим</th><th style="width:100px" title="Максимум контроллеров">MAXCTRL</th><th style="width:100px" title="Максимум ключей">MAXKEYS</th><th style="width:120px">Контроллеров</th><th style="width:110px"></th></tr></thead>
              <tbody id="convsBody"></tbody>
            </table>
          </div>
          <div id="convsPager"></div>
        </div>

        <div class="card-soft">
          <div class="p-3 p-md-4 d-flex flex-wrap gap-2 align-items-center border-bottom">
            <div class="fw-semibold"><i class="bi bi-router me-1"></i>Контроллеры</div>
            <span class="badge badge-soft">${contrs.rows.length}</span>
            <button class="btn btn-brand ms-auto" id="contrAddBtn"><i class="bi bi-plus-lg me-1"></i>Добавить</button>
          </div>
          <div class="table-responsive">
            <table data-colw="contrs" class="table table-clean align-middle mb-0">
              <thead><tr><th style="width:70px">ID</th><th>Конвертер</th><th>Название</th><th style="width:150px">Модель</th><th style="width:80px">Адрес</th><th style="width:110px">Серийник</th><th>Прошивка</th><th style="width:120px">Считывателей</th><th style="width:110px"></th></tr></thead>
              <tbody id="contrsBody"></tbody>
            </table>
          </div>
          <div id="contrsPager"></div>
        </div>`;

      $('contrAddBtn').onclick = () => openContrForm(null);

      $('convsBody').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action]');
        const row = e.target.closest('tr[data-id]');
        if (!row) return;
        const id = Number(row.getAttribute('data-id'));
        if (!btn) return openConvContrs(id, row.getAttribute('data-num') || '');
        if (btn.getAttribute('data-action') === 'edit') return openConvForm(id);
        if (btn.getAttribute('data-action') === 'delete') {
          return confirmDelete('Удалить конвертер?', 'Если к нему привязаны контроллеры, удаление будет отклонено.', async () => {
            await API.del('/devices/convs/' + id);
            renderDevices();
          });
        }
      });

      $('contrsBody').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action]');
        const row = e.target.closest('tr[data-id]');
        if (!row || !btn) return;
        const id = Number(row.getAttribute('data-id'));
        if (btn.getAttribute('data-action') === 'edit') return openContrForm(id);
        if (btn.getAttribute('data-action') === 'delete') {
          return confirmDelete('Удалить контроллер?', 'Вместе с контроллером удалятся его считыватели.', async () => {
            await API.del('/devices/contrs/' + id);
            renderDevices();
          });
        }
      });

      drawConvs();
      drawContrs();
    } catch (e) {
      view.innerHTML = `<div class="alert alert-danger">${esc(e.message)}</div>`;
    }
  }

  function drawConvs() {
    const p = slicePage(convsState.rows, convsState.page, convsState.size);
    $('convsBody').innerHTML = p.rows.length ? p.rows.map((r) => `
      <tr data-id="${r.convid}" data-num="${esc(String(r.cvtnum))}" style="cursor:pointer" title="Показать контроллеры">
        <td class="text-muted-2">${r.convid}</td>
        <td class="fw-semibold">${r.cvtnum}</td>
        <td>${esc(r.name || '—')}</td>
        <td class="small text-muted-2">${esc(r.host || '—')}</td>
        <td class="small">${esc(r.fwver_text || r.fwversion || '—')}</td>
        <td class="small">${esc(r.fmode_text || '—')}</td>
        <td>${r.maxctrl === null || r.maxctrl === undefined ? '<span class="text-muted-2">—</span>' : r.maxctrl}</td>
        <td>${r.maxkeys === null || r.maxkeys === undefined ? '<span class="text-muted-2">—</span>' : r.maxkeys}</td>
        <td>${r.contrs_cnt > 0 ? `<span class="badge badge-ok">${r.contrs_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
        <td class="text-end">
          <button class="btn btn-sm btn-ghost" data-action="edit" title="Изменить"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-sm btn-ghost text-danger" data-action="delete" title="Удалить"><i class="bi bi-trash"></i></button>
        </td>
      </tr>`).join('') : '<tr><td colspan="10" class="empty-state">Конвертеров нет</td></tr>';
    $('convsPager').innerHTML = pagerHtml(p.page, p.total, p.size);
    bindPager($('convsPager'), (page) => { convsState.page = page; drawConvs(); });
  }

  async function openConvContrs(convid, cvtnum) {
    const title = $('convContrsTitle');
    const body = $('convContrsBody');
    title.textContent = cvtnum ? `Контроллеры конвертера № ${cvtnum}` : 'Контроллеры конвертера';
    body.innerHTML = '<div class="p-4 text-center text-muted-2">Загрузка…</div>';
    modal('convContrs').show();
    try {
      const d = await API.get('/devices/contrs?conv=' + convid);
      if (!d.rows.length) {
        body.innerHTML = '<div class="empty-state"><i class="bi bi-router"></i>К конвертеру не подключено ни одного контроллера</div>';
        return;
      }
      body.innerHTML = `
        <div class="table-responsive">
          <table class="table table-clean align-middle mb-0">
            <thead><tr><th style="width:70px">ID</th><th>Название</th><th style="width:150px">Модель</th><th style="width:80px">Адрес</th><th style="width:110px">Серийник</th><th>Прошивка</th><th style="width:120px">Считывателей</th><th style="width:60px"></th></tr></thead>
            <tbody>
              ${d.rows.map((r) => `
                <tr>
                  <td class="text-muted-2">${r.contrid}</td>
                  <td class="fw-semibold">${esc(r.name || '—')}</td>
                  <td class="small">${esc(r.ctrl_model || '—')}</td>
                  <td>${r.addr === null || r.addr === undefined ? '—' : r.addr}</td>
                  <td class="small text-muted-2">${r.serialnum || '—'}</td>
                  <td class="small">${esc(r.fwver || '—')}</td>
                  <td>${r.readers_cnt > 0 ? `<span class="badge badge-soft">${r.readers_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
                  <td class="text-end"><button class="btn btn-sm btn-ghost" data-contr-open="${r.contrid}" title="Открыть контроллер"><i class="bi bi-pencil"></i></button></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="small text-muted-2 mt-3">Всего контроллеров: ${d.rows.length}</div>`;
      body.querySelectorAll('[data-contr-open]').forEach((btn) => {
        btn.onclick = () => {
          modal('convContrs').hide();
          openContrForm(Number(btn.getAttribute('data-contr-open')));
        };
      });
    } catch (e) {
      body.innerHTML = `<div class="alert alert-danger m-3">${esc(e.message)}</div>`;
    }
  }

  function drawContrs() {
    const p = slicePage(contrsState.rows, contrsState.page, contrsState.size);
    $('contrsBody').innerHTML = p.rows.length ? p.rows.map((r) => `
      <tr data-id="${r.contrid}">
        <td class="text-muted-2">${r.contrid}</td>
        <td class="small">${r.conv_name ? `${esc(r.conv_name)} <span class="text-muted-2">(#${r.conv_num})</span>` : '<span class="text-muted-2">—</span>'}</td>
        <td class="fw-semibold">${esc(r.name || '—')}</td>
        <td class="small">${esc(r.ctrl_model || '—')}</td>
        <td>${r.addr === null ? '—' : r.addr}</td>
        <td class="small text-muted-2">${r.serialnum || '—'}</td>
        <td class="small">${esc(r.fwver || '—')}</td>
        <td>${r.readers_cnt > 0 ? `<span class="badge badge-soft">${r.readers_cnt}</span>` : '<span class="text-muted-2">0</span>'}</td>
        <td class="text-end">
          <button class="btn btn-sm btn-ghost" data-action="edit" title="Изменить"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-sm btn-ghost text-danger" data-action="delete" title="Удалить"><i class="bi bi-trash"></i></button>
        </td>
      </tr>`).join('') : '<tr><td colspan="9" class="empty-state">Контроллеров нет</td></tr>';
    $('contrsPager').innerHTML = pagerHtml(p.page, p.total, p.size);
    bindPager($('contrsPager'), (page) => { contrsState.page = page; drawContrs(); });
  }

  async function openConvForm(id) {
    $('convForm').reset();
    $('cvf-convid').value = '';
    $('cvf-cvtnum').value = '';
    $('cvf-host').value = '';
    $('cvf-fwversion').value = '';
    $('cvf-fmode').value = '';
    $('cvf-factive').value = '';
    $('cvf-maxctrl').value = '';
    $('cvf-maxkeys').value = '';
    $('cvf-unbaund').value = '0';
    $('convFormTitle').textContent = 'Конвертер';

    if (id) {
      const d = await API.get('/devices/convs/' + id);
      const c = d.conv;
      $('cvf-convid').value = c.convid;
      $('cvf-name').value = c.name || '';
      $('cvf-unbaund').value = String(c.unbaund ? 1 : 0);
      /* ниже — только показ, выставляется сервером */
      $('cvf-cvtnum').value = c.cvtnum === null || c.cvtnum === undefined ? '' : c.cvtnum;
      $('cvf-host').value = c.host || '';
      $('cvf-fwversion').value = c.fwver_text || c.fwversion || '';
      $('cvf-fmode').value = c.fmode_text || (c.fmode === null || c.fmode === undefined ? '' : 'Mode ' + c.fmode);
      $('cvf-factive').value = c.factive ? 'Да' : 'Нет';
      $('cvf-maxctrl').value = c.maxctrl === null || c.maxctrl === undefined ? '' : c.maxctrl;
      $('cvf-maxkeys').value = c.maxkeys === null || c.maxkeys === undefined ? '' : c.maxkeys;
      $('convFormTitle').textContent = 'Конвертер № ' + c.cvtnum;
    }
    modal('conv').show();
  }

  $('convForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('cvf-convid').value;
    if (!id) return toast('Конвертер создаётся сервером — редактировать можно только существующий', true);
    const payload = {
      NAME: $('cvf-name').value.trim(),
      UNBAUND: $('cvf-unbaund').value
    };
    try {
      await API.put('/devices/convs/' + id, payload);
      modal('conv').hide();
      toast('Сохранено');
      renderDevices();
    } catch (ex) { toast(ex.message, true); }
  });
  /* Модель контроллера по младшему байту CTRLTYPE (как в Guardee) */
  const CTRL_MODELS = { 0x21: 'Gate 2K', 0x24: 'Matrix II Net', 0x25: 'Z5R Net', 0x27: 'Guard Net', 0x28: 'Z5-R WEB' };
  function ctrlModel(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return '';
    return CTRL_MODELS[v & 0xff] || String(v);
  }

  async function openContrForm(id) {
    const convs = await API.get('/devices/convs');
    fillSelect($('ctf-convid'), convs.rows, 'convid', 'name', '— не привязан —');
    $('contrForm').reset();
    $('ctf-contrid').value = '';
    $('ctf-addr').value = '0';
    $('ctf-serialnum').value = '0';
    $('ctf-model').value = '';
    $('ctf-mode').value = '0';
    $('contrFormTitle').textContent = id ? 'Редактирование контроллера' : 'Новый контроллер';
    $('contrReadersBlock').classList.add('d-none');

    if (id) {
      const d = await API.get('/devices/contrs/' + id);
      const c = d.contr;
      $('ctf-contrid').value = c.contrid;
      $('ctf-convid').value = c.convid || '';
      $('ctf-name').value = c.name || '';
      $('ctf-addr').value = c.addr === null ? 0 : c.addr;
      $('ctf-serialnum').value = c.serialnum === null ? 0 : c.serialnum;
      $('ctf-fwver').value = c.fwver || '';
      $('ctf-model').value = c.ctrl_model || ctrlModel(c.ctrltype);
      $('ctf-mode').value = c.mode === null ? 0 : c.mode;
      $('ctf-factive').value = String(c.factive ? 1 : 0);
      $('ctf-dualzones').value = String(c.dualzones ? 1 : 0);
      $('ctf-extmodes').value = String(c.extmodes ? 1 : 0);
      $('ctf-dualbank').value = String(c.dualbank ? 1 : 0);
      $('ctf-unbaund').value = String(c.unbaund ? 1 : 0);

      $('contrReadersBlock').classList.remove('d-none');
      $('contrReaders').innerHTML = d.readers.length
        ? `<div class="table-responsive"><table class="table table-clean mb-0">
             <thead><tr><th style="width:70px">ID</th><th>Название</th><th style="width:90px">Адрес</th><th style="width:110px">Открытие, с</th><th style="width:60px"></th></tr></thead>
             <tbody>${d.readers.map((r) => `
               <tr>
                 <td class="text-muted-2">${r.readerid}</td>
                 <td><input class="form-control form-control-sm" data-reader-name="${r.readerid}" value="${esc(r.name || '')}" maxlength="50"></td>
                 <td>${r.busaddr === null ? '—' : r.busaddr}</td>
                 <td class="text-muted-2">${r.opentime || 0}</td>
                 <td class="text-end"><button type="button" class="btn btn-sm btn-ghost" data-reader-save="${r.readerid}" title="Сохранить название"><i class="bi bi-check2"></i></button></td>
               </tr>`).join('')}</tbody>
           </table></div>
           <div class="small text-muted-2 mt-2">Названия считывателей можно менять — изменения сохраняются отдельно, кнопкой ✓</div>`
        : '<div class="text-muted-2 small">Считывателей нет</div>';

      const saveReader = async (readerId) => {
        const input = $('contrReaders').querySelector('[data-reader-name="' + readerId + '"]');
        const r = d.readers.find((x) => String(x.readerid) === String(readerId));
        if (!input || !r) return;
        try {
          await API.put('/devices/readers/' + readerId, {
            NAME: input.value.trim(),
            BUSADDR: r.busaddr,
            OPENTIME: r.opentime,
            LETTIME: r.lettime,
            MAXTIME: r.maxtime,
            FOPENDOOR: r.fopendoor
          });
          r.name = input.value.trim();
          toast('Название считывателя сохранено');
        } catch (ex) {
          toast(ex.message, true);
        }
      };

      $('contrReaders').querySelectorAll('[data-reader-save]').forEach((btn) => {
        btn.onclick = () => saveReader(btn.getAttribute('data-reader-save'));
      });
      $('contrReaders').querySelectorAll('[data-reader-name]').forEach((inp) => {
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            saveReader(inp.getAttribute('data-reader-name'));
          }
        });
      });
    }
    modal('contr').show();
  }

  $('contrForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('ctf-contrid').value;
    const payload = {
      NAME: $('ctf-name').value.trim(),
      FWVER: $('ctf-fwver').value.trim(),
      MODE: $('ctf-mode').value,
      UNBAUND: $('ctf-unbaund').value
    };
    if (!payload.NAME) return toast('Укажите название', true);
    try {
      if (id) await API.put('/devices/contrs/' + id, payload); else await API.post('/devices/contrs', payload);
      modal('contr').hide();
      toast(id ? 'Сохранено' : 'Контроллер добавлен');
      renderDevices();
    } catch (ex) { toast(ex.message, true); }
  });

  /* ---------- Подтверждение ---------- */
  function confirmDelete(title, text, action, opts) {
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    const okBtn = $('confirmOk');
    okBtn.textContent = (opts && opts.ok) || 'Удалить';
    okBtn.onclick = async () => {
      try {
        const r = await action();
        modal('confirm').hide();
        toast((r && r.toast) || (opts && opts.done) || 'Удалено');
      } catch (e) { toast(e.message, true); }
    };
    modal('confirm').show();
  }

  /* ---------- Запуск ---------- */
  async function init() {
    try {
      const me = await API.get('/me');
      $('whoami').textContent = me.user;
    } catch { /* редирект уже случился */ }

    $('personDetailModal').addEventListener('hidden.bs.modal', () => { person.detailOpen = false; });

    $('carMergeForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const checked = document.querySelector('input[name="carMergeKeep"]:checked');
      const keepId = checked ? Number(checked.value) : 0;
      const ids = [...state.cars.selected];
      if (!keepId) return toast('Выберите машину, к которой приклеиваем', true);
      const btn = $('carMergeSubmitBtn');
      try {
        btn.disabled = true;
        const d = await API.post('/cars/merge', { keepId, ids });
        modal('carMerge').hide();
        state.cars.selected.clear();
        syncCarSelection();
        toast(`Склеено машин: ${d.removed}, владельцев у оставшейся: ${d.owners}`);
        await loadCars();
      } catch (ex) {
        toast(ex.message, true);
      } finally {
        btn.disabled = false;
      }
    });
    $('phoneForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = $('pnf-id').value;
      const phone = $('pnf-phone').value.replace(/\D/g, '');
      if (phone.length < 5) return toast('Введите номер', true);
      try {
        $('phoneSaveBtn').disabled = true;
        const res = await API.put('/phones/' + id, {
          PHONE: phone,
          PHONE_TYPE: Number($('pnf-type').value),
          IS_PRIMARY: $('pnf-primary').checked
        });
        modal('phone').hide();
        toast(res && res.warning ? res.warning : 'Телефон сохранён');
        if (person.detailOpen) openPerson(person.id, true);
      } catch (ex) {
        toast(ex.message, true);
      } finally {
        $('phoneSaveBtn').disabled = false;
      }
    });
    $('mergeForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const checked = document.querySelector('input[name="mergeKeep"]:checked');
      const keepId = checked ? Number(checked.value) : 0;
      const ids = mergeCtx.ids.slice();
      if (!keepId) return toast('Выберите запись, к которой приклеиваем', true);
      const btn = $('mergeSubmitBtn');
      try {
        btn.disabled = true;
        const d = await API.post('/people/merge', { keepId, ids });
        modal('merge').hide();
        toast(`Склеено записей: ${d.removed}, перенесено карт: ${d.cards}`);
        if (mergeCtx.after) await mergeCtx.after();
      } catch (ex) {
        toast(ex.message, true);
      } finally {
        btn.disabled = false;
      }
    });

    $('logoutBtn').addEventListener('click', async () => {
      await API.post('/logout');
      location.href = '/login';
    });

    $('reloadBtn').addEventListener('click', () => route());

    applySidebarState();
    const sb = $('sidebarToggle');
    if (sb) {
      sb.addEventListener('click', () => {
        const collapsed = !document.body.classList.contains('sidebar-collapsed');
        document.body.classList.toggle('sidebar-collapsed', collapsed);
        prefs.set('sidebar.collapsed', collapsed);
        applySidebarState();
      });
    }

    colwObserver.observe(document.body, { childList: true, subtree: true });

    await lookups().catch(() => null);
    window.addEventListener('hashchange', route);
    if (!location.hash) location.hash = '#/overview';
    route();
  }

  /* ---------- Сворачивание левой панели ---------- */
  function applySidebarState() {
    const collapsed = prefs.get('sidebar.collapsed', false) === true;
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    const btn = $('sidebarToggle');
    if (btn) {
      btn.title = collapsed ? 'Развернуть меню' : 'Свернуть меню';
      const ic = btn.querySelector('i');
      if (ic) ic.className = 'bi ' + (collapsed ? 'bi-layout-sidebar-inset' : 'bi-list');
    }
  }

  /* ---------- Ширина столбцов таблиц: тянем мышкой, запоминаем ---------- */
  function ensureColgroup(table, widths) {
    let cg = table.querySelector('colgroup');
    if (!cg) {
      cg = document.createElement('colgroup');
      table.insertBefore(cg, table.firstChild);
    }
    cg.innerHTML = '';
    widths.forEach((w) => {
      const col = document.createElement('col');
      if (w) col.style.width = Math.max(30, Math.round(w)) + 'px';
      cg.appendChild(col);
    });
    return cg;
  }

  function initResizableTable(table) {
    const key = table.getAttribute('data-colw');
    if (!key || table.getAttribute('data-colw-ready')) return;
    table.setAttribute('data-colw-ready', '1');

    const ths = [...table.querySelectorAll('thead th')];
    if (ths.length < 2) return;

    const saved = prefs.get('colw.' + key, null);
    if (Array.isArray(saved) && saved.length === ths.length) {
      ensureColgroup(table, saved);
      table.classList.add('has-colw');
      table.style.width = 'auto';
    }

    ths.forEach((th, i) => {
      const h = document.createElement('span');
      h.className = 'col-resize';
      h.title = 'Потяните, чтобы изменить ширину. Двойной клик — сбросить';
      th.appendChild(h);

      h.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });

      h.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const thsNow = [...table.querySelectorAll('thead th')];
        const widths = thsNow.map((x) => Math.max(30, Math.round(x.getBoundingClientRect().width)));
        ensureColgroup(table, widths);
        table.classList.add('has-colw');
        table.style.width = 'auto';
        const col = table.querySelectorAll('colgroup col')[i];
        const startX = e.clientX;
        const startW = widths[i];

        const onMove = (ev) => {
          const w = Math.max(30, Math.round(startW + (ev.clientX - startX)));
          col.style.width = w + 'px';
        };
        const onUp = () => {
          document.removeEventListener('mousemove', onMove);
          document.querySelectorAll('.col-resize.dragging').forEach((x) => x.classList.remove('dragging'));
          const now = [...table.querySelectorAll('colgroup col')].map((c) => Math.round(parseFloat(c.style.width) || 0));
          prefs.set('colw.' + key, now);
        };
        h.classList.add('dragging');
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp, { once: true });
      });

      h.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const cg = table.querySelector('colgroup');
        if (cg) cg.remove();
        table.classList.remove('has-colw');
        table.style.width = '';
        prefs.set('colw.' + key, null);
      });
    });
  }

  function initAllResizableTables() {
    document.querySelectorAll('table[data-colw]').forEach(initResizableTable);
  }

  /* следим за перерисовкой таблиц: после каждого рендера навешиваем ресайз */
  let colwTimer = null;
  const colwObserver = new MutationObserver(() => {
    clearTimeout(colwTimer);
    colwTimer = setTimeout(initAllResizableTables, 60);
  });

  init();
})();