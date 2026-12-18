'use strict';

/* Журнал возможностей (FAQ): чтение дерева из базы и сборка docs/FEATURES.md */

const fs = require('fs');
const path = require('path');
const db = require('./db');

const DOC_PATH = path.join(__dirname, '..', 'docs', 'FEATURES.md');
const VERSION = require('../package.json').version;

/* Дерево категорий с вопросами */
async function tree() {
  const cats = await db.query('select ID, CODE, TITLE, ICON, SORT from FAQ_CAT order by SORT, ID');
  const items = await db.query('select ID, CAT_ID, QUESTION, ANSWER, SINCE, SORT from FAQ_ITEM order by SORT, ID');

  return cats.map((c) => ({
    id: (c.code || 'cat-' + c.id).trim(),
    catId: Number(c.id),
    title: c.title,
    icon: (c.icon || 'bi-dot').trim(),
    sort: Number(c.sort) || 0,
    items: items
      .filter((i) => Number(i.cat_id) === Number(c.id))
      .map((i) => ({
        itemId: Number(i.id),
        q: i.question,
        a: i.answer || '',
        since: i.since || ''
      }))
  }));
}

/* Пересобрать docs/FEATURES.md из базы */
async function buildDoc() {
  const cats = await tree();
  const total = cats.reduce((s, c) => s + c.items.length, 0);
  const today = new Date().toLocaleDateString('ru-RU').split('.').reverse().join('-');

  let md = `# Журнал возможностей Guardee Admin

Версия: **${VERSION}** · обновлён: **${today}**
Разделов: **${cats.length}** · возможностей: **${total}**

> Это автогенерируемый документ. Источник — таблицы \`FAQ_CAT\` / \`FAQ_ITEM\`
> (редактируются в панели на странице «Помощь»); из них же собирается
> страница помощи \`/help\`.

---

## Содержание

${cats.map((c, i) => `${i + 1}. [${c.title}](#${i + 1}-${c.id})`).join('\n')}

---
`;

  cats.forEach((c, ci) => {
    md += `\n## ${ci + 1}. ${c.title}\n\n`;
    md += `Пунктов: ${c.items.length}\n\n`;
    c.items.forEach((it, ii) => {
      md += `### ${ci + 1}.${ii + 1}. ${it.q}\n\n`;
      md += `${it.a}\n\n`;
      md += `*Появилось: ${it.since || '—'}*\n\n`;
    });
  });

  md += `---

## Как вести журнал

1. Откройте панель: **Помощь** в боковом меню (\`#/help\`).
2. Добавьте категорию или вопрос — изменения сразу попадают в базу и в этот документ.
3. Страница \`/help\` показывает то же самое всем посетителям.

Исторический источник первой версии журнала — \`public/js/features-data.js\`
(использовался для первичного наполнения, \`tools/seed-faq.js\`).
`;

  fs.mkdirSync(path.dirname(DOC_PATH), { recursive: true });
  fs.writeFileSync(DOC_PATH, md, 'utf8');
  return { cats: cats.length, items: total };
}

module.exports = { tree, buildDoc, DOC_PATH, VERSION };