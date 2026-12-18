# Деплой тестового релиза

Версия: **1.1.0-test.1**. Приложение — Node.js (Express 5) + Firebird 5, статика на Bootstrap 5.

---

## 1. Что в поставке

| Папка / файл | Назначение |
|---|---|
| `server/` | сервер: роуты, подключение к Firebird, авторизация |
| `public/` | лендинг, вход, панель, CSS/JS, иконки и баннеры |
| `sql/` | разовые SQL-скрипты миграции (нужны только при переносе базы) |
| `tools/` | скрипты переноса/склейки данных (запускаются вручную) |
| `deploy/` | установка службы и проверка работоспособности |
| `node_modules/` | зависимости (в архиве с модулями) |
| `package.json`, `package-lock.json` | описание зависимостей |
| `.env.example` | шаблон настроек |
| `start.bat` | запуск в консоли |
| `DEPLOY.md`, `RELEASE-NOTES.md` | эта инструкция и список изменений |

Секретов в поставке нет: `.env` создаётся на месте из `.env.example`.

---

## 1a. Как собрать архив

На машине разработчика, из папки проекта:

```
build-deploy.bat              архив со всеми зависимостями (node_modules внутри)
build-deploy.bat /nomodules   без node_modules (на сервере npm ci --omit=dev)
build-deploy.bat /check       сначала прогнать проверки панели
build-deploy.bat /open        открыть папку release после сборки
```

Батник проверяет Node.js, берёт версию из `package.json`, вызывает
`scripts/make-release.ps1` и печатает путь архива, размер и SHA256.
Результат — `release\guardee-admin-<версия>.zip` и `.sha256`.

---
## 2. Требования

- Windows Server 2016+ / Windows 10+ (или Linux с адаптацией шагов запуска)
- **Node.js 20+** (проверено на Node 26), `node -v`
- **Firebird 5.0** (служба `FirebirdServerDefaultInstance`), порт 3050
- База СКУД (файл `.fdb`) — доступна по локальному пути или по сети
- Свободный порт (по умолчанию 8080)
- Учётная запись Firebird с доступом к базе (по умолчанию `SYSDBA` / `masterkey` — на тесте допустимо, на бою сменить)

---

## 3. Установка

### 3.1. Распаковать

```
C:\apps\guardee-admin\
```

### 3.2. Настроить `.env`

```powershell
Copy-Item .env.example .env
notepad .env
```

Обязательно поправить:

```ini
PORT=8080
FB_HOST=localhost
FB_PORT=3050
FB_DATABASE=F:/support/alexey/GUARDEE.FDB
FB_USER=SYSDBA
FB_PASSWORD=masterkey
ADMIN_USER=admin
ADMIN_PASSWORD=<свой пароль>
SESSION_SECRET=<длинная случайная строка>
```

> `.env` в git и в архив не попадает — это единственный файл с секретами.

### 3.3. Установить зависимости (если архив без `node_modules`)

```powershell
npm ci --omit=dev
```

### 3.4. Проверить запуск

```powershell
npm start
```

Ожидаемо: в консоли `Guardee Admin on http://localhost:8080`, в браузере открывается лендинг, `/login` пускает под `ADMIN_USER`.

---

## 4. Запуск как служба Windows

### Вариант А — NSSM (рекомендуется)

```powershell
# один раз: скачать nssm.exe и положить в PATH
deploy\install-service.ps1 -Install -NssmPath C:\tools\nssm.exe
```

Скрипт создаст службу `GuardeeAdmin`, включит автозапуск и запустит её.

Управление:

```powershell
Get-Service GuardeeAdmin
Restart-Service GuardeeAdmin
deploy\install-service.ps1 -Uninstall
```

### Вариант Б — планировщик задач (без внешних утилит)

```powershell
schtasks /Create /TN "GuardeeAdmin" /SC ONSTART /RU SYSTEM /RL HIGHEST ^
  /TR "node C:\apps\guardee-admin\server\index.js"
```

Логи пишутся в `logs\app.log`, если запускать через `start.bat >> logs\app.log 2>&1`.

### Проверка службы

```powershell
deploy\healthcheck.ps1 -Port 8080
```

Скрипт проверяет `/` (лендинг), `/login` и `/api/public/stats` (доступ к базе) и печатает итог.

---

## 5. Порядок выкладки тестового релиза

1. **Бэкап базы** (обязательно, если деплой на ту же базу):
   ```powershell
   gbak -b -user SYSDBA -password masterkey localhost:F:\support\alexey\GUARDEE.FDB D:\backup\GUARDEE_2026-12-08.fbk
   ```
2. Остановить текущую версию: `Stop-Service GuardeeAdmin` (или Ctrl+C).
3. Распаковать новый архив **в отдельную папку** (например, `C:\apps\guardee-admin-1.1.0-test.1`).
4. Скопировать `.env` из старой папки в новую.
5. Запустить: `npm start` в новой папке, проверить `deploy\healthcheck.ps1`.
6. Переключить службу на новую папку (NSSM: переустановить с новым `-AppDirectory`).
7. Проверить в браузере: лендинг, вход, обзор, люди, карты, машины, профили, оборудование.

---

## 6. Откат

1. Остановить службу.
2. Вернуть папку предыдущей версии (или переустановить службу на неё).
3. Если база менялась — восстановить из `.fbk`:
   ```powershell
   gbak -c -user SYSDBA -password masterkey D:\backup\GUARDEE_2026-12-08.fbk localhost:F:\support\alexey\GUARDEE.FDB
   ```

> Копирование файла базы поверх работающего сервера Firebird **недопустимо** — только `gbak` или при остановленной службе.

---

## 7. Чек-лист приёмки тестового релиза

- [ ] `deploy\healthcheck.ps1` — все проверки зелёные
- [ ] Лендинг открывается, цифры на нём совпадают с базой
- [ ] Вход под `ADMIN_USER` работает, неверный пароль отклоняется
- [ ] Обзор: три показателя + лента событий обновляется
- [ ] Люди: поиск, фильтр по отделу, карточка человека, вкладки карт/машин/телефонов
- [ ] Карты: колонка «Пульт», правка и удаление
- [ ] Машины: склейка выбранных, владельцы
- [ ] Профили: добавление/удаление временных зон
- [ ] Оборудование: клик по конвертеру показывает контроллеры, правка контроллера (только название/прошивка/режим/задействован)
- [ ] Ошибок в консоли браузера нет

---

## 8. Частые проблемы

| Симптом | Причина | Решение |
|---|---|---|
| `Error occurred during login` | неверные `FB_USER`/`FB_PASSWORD` или база не найдена | проверить `.env`, путь к `.fdb`, запущена ли служба Firebird |
| `Cannot find module 'express'` | не установлены зависимости | `npm ci --omit=dev` |
| Порт занят `EADDRINUSE` | уже запущен другой экземпляр | сменить `PORT` или остановить старый процесс |
| Белый экран в панели | старая статика в кэше | жёсткое обновление (Ctrl+F5) или `?v=` в HTML |
| Служба не стартует | неверный путь к `node` | указать полный путь в NSSM (`where node`) |
| HTTP 501 на всех адресах | порт занят другим процессом или «мёртвым» сокетом | `Get-NetTCPConnection -LocalPort <порт>`, сменить `PORT` |
| `Invoke-WebRequest` ругается на прокси | в системе задан прокси | добавить `-NoProxy` или `127.0.0.1` в исключения |
