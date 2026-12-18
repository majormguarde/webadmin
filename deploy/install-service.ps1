# Требует прав администратора.
# Установка/удаление службы Windows для панели Guardee Admin через NSSM.
#
#   .\install-service.ps1 -Install -NssmPath C:\tools\nssm.exe
#   .\install-service.ps1 -Uninstall
#
# NSSM (Non-Sucking Service Manager) — https://nssm.cc/download

[CmdletBinding()]
param(
  [switch]$Install,
  [switch]$Uninstall,
  [string]$ServiceName = 'GuardeeAdmin',
  [string]$NssmPath = 'nssm.exe',
  [string]$AppDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
  [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'

function Fail($msg) { Write-Host "ОШИБКА: $msg" -ForegroundColor Red; exit 1 }
function Ok($msg) { Write-Host "  $msg" -ForegroundColor Green }

if ($Uninstall) {
  $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  if (-not $svc) { Write-Host "Служба $ServiceName не установлена."; exit 0 }
  if ($svc.Status -ne 'Stopped') { Stop-Service -Name $ServiceName -Force }
  & $NssmPath remove $ServiceName confirm 2>$null
  if ($LASTEXITCODE -ne 0) { & sc.exe delete $ServiceName | Out-Null }
  Ok "Служба $ServiceName удалена"
  exit 0
}

if (-not $Install) {
  Write-Host 'Укажите -Install или -Uninstall'
  exit 1
}

# --- проверки ---------------------------------------------------------------
$node = (Get-Command node -ErrorAction SilentlyContinue)
if (-not $node) { Fail 'node.exe не найден в PATH. Установите Node.js 20+.' }
Ok "Node: $($node.Source)"

try { & $NssmPath version 2>$null | Out-Null } catch { }
if ($LASTEXITCODE -ne 0) { Fail "Не найден nssm.exe ($NssmPath). Скачайте с https://nssm.cc/download и укажите -NssmPath." }
Ok "NSSM: $NssmPath"

if (-not (Test-Path (Join-Path $AppDirectory 'server\index.js'))) {
  Fail "В папке $AppDirectory нет server\index.js"
}
Ok "Папка приложения: $AppDirectory"

$envFile = Join-Path $AppDirectory '.env'
if (-not (Test-Path $envFile)) {
  Write-Host "  ВНИМАНИЕ: нет .env — служба запустится со значениями по умолчанию" -ForegroundColor Yellow
} else {
  Ok '.env найден'
}

$logs = Join-Path $AppDirectory 'logs'
if (-not (Test-Path $logs)) { New-Item -ItemType Directory -Path $logs | Out-Null }

# --- установка --------------------------------------------------------------
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existing) {
  if ($existing.Status -ne 'Stopped') { Stop-Service -Name $ServiceName -Force }
  Ok "Служба $ServiceName уже есть — перенастраиваем"
} else {
  & $NssmPath install $ServiceName $node.Source | Out-Null
  Ok "Служба $ServiceName создана"
}

& $NssmPath set $ServiceName AppDirectory $AppDirectory | Out-Null
& $NssmPath set $ServiceName AppParameters 'server\index.js' | Out-Null
& $NssmPath set $ServiceName DisplayName 'Guardee Admin (СКУД)' | Out-Null
& $NssmPath set $ServiceName Description 'Веб-панель управления СКУД: люди, карты, машины, телефоны, оборудование' | Out-Null
& $NssmPath set $ServiceName Start SERVICE_AUTO_START | Out-Null
& $NssmPath set $ServiceName AppEnvironmentExtra "PORT=$Port" "NODE_ENV=production" | Out-Null
& $NssmPath set $ServiceName AppStdout (Join-Path $logs 'service.log') | Out-Null
& $NssmPath set $ServiceName AppStderr (Join-Path $logs 'service.log') | Out-Null
& $NssmPath set $ServiceName AppRotateFiles 1 | Out-Null
& $NssmPath set $ServiceName AppRotateOnline 1 | Out-Null
& $NssmPath set $ServiceName AppRotateBytes 10485760 | Out-Null

Start-Service -Name $ServiceName
Start-Sleep -Seconds 2

$svc = Get-Service -Name $ServiceName
Ok "Статус службы: $($svc.Status)"
Write-Host ""
Write-Host "  Панель:     http://localhost:$Port"
Write-Host "  Логи:       $logs\service.log"
Write-Host "  Проверка:   .\deploy\healthcheck.ps1 -Port $Port"
Write-Host "  Остановка:  Stop-Service $ServiceName"
