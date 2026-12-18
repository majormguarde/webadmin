# Проверка работоспособности панели Guardee Admin.
#
#   .\healthcheck.ps1
#   .\healthcheck.ps1 -Port 8081
#
# Проверяет: лендинг, страницу входа и доступ к базе через /api/public/stats.

[CmdletBinding()]
param(
  [string]$HostName = 'localhost',
  [int]$Port = 8080,
  [int]$TimeoutSec = 10
)

$ErrorActionPreference = 'Stop'
$base = "http://${HostName}:$Port"
$failed = 0

function Check($name, $script) {
  try {
    $result = & $script
    Write-Host ("  [OK]   {0} — {1}" -f $name, $result) -ForegroundColor Green
  } catch {
    Write-Host ("  [FAIL] {0} — {1}" -f $name, $_.Exception.Message) -ForegroundColor Red
    $script:failed++
  }
}

Write-Host ""
Write-Host "Проверка $base" -ForegroundColor Cyan
Write-Host ""

Check 'лендинг /' {
  $r = Invoke-WebRequest -Uri "$base/" -UseBasicParsing -TimeoutSec $TimeoutSec
  if ($r.StatusCode -ne 200) { throw "HTTP $($r.StatusCode)" }
  if ($r.Content -notmatch 'Панель СКУД') { throw 'на странице нет заголовка панели' }
  "HTTP 200, $([math]::Round($r.Content.Length / 1KB)) КБ"
}

Check 'вход /login' {
  $r = Invoke-WebRequest -Uri "$base/login" -UseBasicParsing -TimeoutSec $TimeoutSec
  if ($r.StatusCode -ne 200) { throw "HTTP $($r.StatusCode)" }
  "HTTP 200"
}

Check 'база /api/public/stats' {
  $r = Invoke-WebRequest -Uri "$base/api/public/stats" -UseBasicParsing -TimeoutSec $TimeoutSec
  if ($r.StatusCode -ne 200) { throw "HTTP $($r.StatusCode)" }
  $s = $r.Content | ConvertFrom-Json
  if ($null -eq $s.people) { throw 'в ответе нет поля people' }
  "люди $($s.people), карты $($s.cards), машины $($s.cars)"
}

Write-Host ""
if ($failed -gt 0) {
  Write-Host "ИТОГ: есть ошибки ($failed). Смотрите logs\service.log и .env" -ForegroundColor Red
  exit 1
}

Write-Host "ИТОГ: всё работает" -ForegroundColor Green
exit 0
