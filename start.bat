@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist node_modules (
  echo Устанавливаю зависимости...
  call npm install
)

echo.
echo   Guardee Admin
echo   http://localhost:8080
echo   Остановить: Ctrl+C
echo.

node server\index.js
pause
