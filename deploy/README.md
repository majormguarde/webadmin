# Служебные скрипты деплоя

## install-service.ps1

Устанавливает панель как службу Windows через [NSSM](https://nssm.cc/) (некоммерческая утилита, один `nssm.exe`).

```powershell
# установить (папка берётся текущая)
.\deploy\install-service.ps1 -Install -NssmPath C:\tools\nssm.exe

# другой порт / другая папка
.\deploy\install-service.ps1 -Install -NssmPath C:\tools\nssm.exe -AppDirectory C:\apps\guardee-admin -Port 8080

# удалить
.\deploy\install-service.ps1 -Uninstall
```

Что делает:

- проверяет наличие `nssm.exe`, `node.exe`, `.env`;
- создаёт службу `GuardeeAdmin` с автозапуском;
- пишет stdout/stderr в `logs\service.log` с ротацией;
- запускает службу и печатает статус.

## healthcheck.ps1

Проверяет, что приложение живо и видит базу.

```powershell
.\deploy\healthcheck.ps1                 # localhost:8080
.\deploy\healthcheck.ps1 -Port 8081
```

Проверки: `/` (лендинг, 200), `/login` (200), `/api/public/stats` (200 и JSON с полями `people`, `cards`).
