/**
 * Собирает docs/FEATURES.md из журнала возможностей public/js/features-data.js.
 *
 *   node tools/gen-features-doc.js
 *
 * Журнал правится в одном месте — public/js/features-data.js,
 * страница /help и этот документ всегда совпадают.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const dataPath = path.join(root, 'public', 'js', 'features-data.js');
const outPath = path.join(root, 'docs', 'FEATURES.md');

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(dataPath, 'utf8'), sandbox);

const data = sandbox.window.FEATURES;
if (!data || !Array.isArray(data.categories)) {
  console.error('Не удалось прочитать FEATURES из', dataPath);
  process.exit(1);
}

const total = data.categories.reduce((s, c) => s + c.items.length, 0);
const pad = (n) => String(n).padStart(2, '0');

let md = `# Журнал возможностей Guardee Admin

Версия: **${data.version}** · обновлён: **${data.updated}**
Разделов: **${data.categories.length}** · возможностей: **${total}**

> Это автогенерируемый документ. Источник — \`public/js/features-data.js\`;
> из него же собирается страница помощи \`/help\`.
> Дополняя приложение, добавьте пункт в журнал и выполните
> \`node tools/gen-features-doc.js\`.

---

## Содержание

${data.categories.map((c, i) => `${i + 1}. [${c.title}](#${i + 1}-${c.id})`).join('\n')}

---
`;

data.categories.forEach((c, ci) => {
  md += `\n## ${ci + 1}. ${c.title}\n\n`;
  md += `Файл журнала: \`${c.id}\` · пунктов: ${c.items.length}\n\n`;
  c.items.forEach((it, ii) => {
    md += `### ${ci + 1}.${ii + 1}. ${it.q}\n\n`;
    md += `${it.a}\n\n`;
    md += `*Появилось: ${it.since || '—'}*\n\n`;
  });
});

md += `---

## Как вести журнал

1. Откройте \`public/js/features-data.js\`.
2. Добавьте пункт в нужную категорию: \`{ q: 'вопрос-возможность', a: 'как работает', since: 'версия' }\`.
3. Новая категория — новый объект в \`categories\` с \`id\`, \`title\`, \`icon\` (имя иконки bootstrap-icons).
4. Выполните \`node tools/gen-features-doc.js\` — обновится этот файл.
5. Страница \`/help\` подхватит изменения сама (жёсткое обновление Ctrl+F5, если браузер закэшировал).
`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, md, 'utf8');

console.log(`docs/FEATURES.md: ${data.categories.length} разделов, ${total} пунктов, ${md.length} байт`);
