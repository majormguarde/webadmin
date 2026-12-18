@echo off
chcp 65001 >nul 2>&1
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

rem ============================================================================
rem  Guardee Admin - сборка деплой-архива
rem
rem  build-deploy.bat            собрать архив со всеми зависимостями
rem  build-deploy.bat /nomodules  без node_modules (на сервере npm ci --omit=dev)
rem  build-deploy.bat /check      сначала прогнать проверки панели
rem  build-deploy.bat /open       открыть папку release после сборки
rem  build-deploy.bat /nopause    не ждать нажатия клавиши
rem ============================================================================

set "WITH_MODULES=-WithModules"
set "RUN_CHECK=0"
set "OPEN_DIR=0"
set "PAUSE_AT_END=1"

:parse
if "%~1"=="" goto start
if /i "%~1"=="/nomodules" (set "WITH_MODULES=" & shift & goto parse)
if /i "%~1"=="/check"     (set "RUN_CHECK=1" & shift & goto parse)
if /i "%~1"=="/open"      (set "OPEN_DIR=1" & shift & goto parse)
if /i "%~1"=="/nopause"   (set "PAUSE_AT_END=0" & shift & goto parse)
if /i "%~1"=="/?"         goto usage
if /i "%~1"=="/help"      goto usage
echo Неизвестный параметр: %~1
goto usage

:usage
echo.
echo  build-deploy.bat [параметры]
echo.
echo    /nomodules   не включать node_modules в архив
echo    /check       перед сборкой прогнать проверки панели
echo    /open        открыть папку release после сборки
echo    /nopause     не ждать нажатия клавиши
echo.
goto done_ok

:start
echo.
echo  ============================================
echo   Guardee Admin - сборка деплой-архива
echo  ============================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo  [ОШИБКА] Node.js не найден в PATH.
  echo           Установите Node.js 20+ и повторите.
  goto fail
)

for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "VERSION=%%v"
if "%VERSION%"=="" set "VERSION=неизвестна"

if defined WITH_MODULES (set "MODS_TEXT=включаются") else (set "MODS_TEXT=без node_modules")

echo  Версия:        !VERSION!
echo  node_modules:  !MODS_TEXT!
if "%RUN_CHECK%"=="1" (echo  Проверки:      да) else (echo  Проверки:      нет)
echo.

if "%RUN_CHECK%"=="1" (
  echo  [1/2] Проверяю панель ^(npm run check:browser^)...
  call npm run check:browser
  if errorlevel 1 (
    echo.
    echo  [ОШИБКА] Проверки не прошли - сборка остановлена.
    goto fail
  )
  echo  Проверки пройдены.
  echo.
)

echo  [2/2] Собираю архив...
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\make-release.ps1" %WITH_MODULES%
if errorlevel 1 (
  echo.
  echo  [ОШИБКА] Сборка архива не удалась.
  goto fail
)

echo.
echo  --------------------------------------------
for /f "delims=" %%f in ('dir /b /o-d "release\*.zip" 2^>nul') do (
  if not defined LATEST set "LATEST=%%f" & goto found
)
:found
if defined LATEST (
  echo  Архив:  release\!LATEST!
  for %%s in ("release\!LATEST!") do echo  Размер: %%~zs байт
  if exist "release\!LATEST!.sha256" (
    set /p "HASH="<"release\!LATEST!.sha256"
    echo  SHA256: !HASH!
  )
) else (
  echo  Архив не найден - проверьте вывод выше.
)
echo  --------------------------------------------
echo.

if "%OPEN_DIR%"=="1" start "" "release"

echo  Дальше: распаковать архив на сервере, положить рядом .env
echo          и запустить start.bat (или службу из deploy\install-service.ps1).
echo.

if "%PAUSE_AT_END%"=="1" pause
endlocal & exit /b 0

:fail
echo.
if "%PAUSE_AT_END%"=="1" pause
endlocal & exit /b 1

:done_ok
if "%PAUSE_AT_END%"=="1" pause
endlocal & exit /b 0
