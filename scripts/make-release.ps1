# Сборка архива тестового релиза.
#
#   .\scripts\make-release.ps1                 # без node_modules
#   .\scripts\make-release.ps1 -WithModules    # самодостаточный архив (дольше, ~37 МБ)
#
# Результат: ..\release\guardee-admin-<версия>.zip + .sha256

[CmdletBinding()]
param(
  [switch]$WithModules,
  [string]$OutDir
)

$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $OutDir) { $OutDir = Join-Path $root 'release' }

$pkg = Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $pkg.version
$suffix = if ($WithModules) { '' } else { '-nomodules' }
$zipName = "guardee-admin-$version$suffix.zip"
$zipPath = Join-Path $OutDir $zipName

if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }

$stage = Join-Path ([System.IO.Path]::GetTempPath()) ("guardee-release-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $stage | Out-Null

Write-Host "Версия: $version"
Write-Host "Сборка: $stage"

# --- что попадает в релиз ----------------------------------------------------
$include = @(
  'server', 'public', 'sql', 'tools', 'deploy', 'scripts', 'docs',
  'package.json', 'package-lock.json', '.env.example',
  'start.bat', 'build-deploy.bat', 'README.md', 'DEPLOY.md', 'RELEASE-NOTES.md'
)
$excludeDirs = @('node_modules', '_shots', 'release', 'logs', '_work', 'test', '.git')

foreach ($item in $include) {
  $src = Join-Path $root $item
  if (-not (Test-Path $src)) { Write-Host "  пропуск (нет файла): $item" -ForegroundColor Yellow; continue }
  Copy-Item -Path $src -Destination $stage -Recurse -Force
}

# чистим случайный мусор внутри скопированного
Get-ChildItem -Path $stage -Recurse -Directory -Force |
  Where-Object { $excludeDirs -contains $_.Name } |
  ForEach-Object { Remove-Item $_.FullName -Recurse -Force }
Get-ChildItem -Path $stage -Recurse -File -Force -Include '.env', '*.log' -ErrorAction SilentlyContinue |
  ForEach-Object { Remove-Item $_.FullName -Force }

# --- зависимости -------------------------------------------------------------
if ($WithModules) {
  $nm = Join-Path $root 'node_modules'
  if (Test-Path $nm) {
    Write-Host '  копирую node_modules…'
    Copy-Item -Path $nm -Destination (Join-Path $stage 'node_modules') -Recurse -Force -ErrorAction SilentlyContinue
  } else {
    Write-Host '  node_modules не найден — установите: npm ci' -ForegroundColor Yellow
  }
}

# --- архив -------------------------------------------------------------------
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

# собираем архив вручную: пути внутри zip через «/», чтобы распаковывалось и на Linux
$zipStream = [System.IO.File]::Open($zipPath, [System.IO.FileMode]::CreateNew)
$archive = New-Object System.IO.Compression.ZipArchive($zipStream, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($file in Get-ChildItem -Path $stage -Recurse -File) {
    $rel = $file.FullName.Substring($stage.Length + 1).Replace('\', '/')
    $entry = $archive.CreateEntry($rel, [System.IO.Compression.CompressionLevel]::Optimal)
    $entryStream = $entry.Open()
    $fs = [System.IO.File]::OpenRead($file.FullName)
    try { $fs.CopyTo($entryStream) } finally { $fs.Dispose(); $entryStream.Dispose() }
  }
} finally {
  $archive.Dispose()
  $zipStream.Dispose()
}

$hash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash
"$hash  $zipName" | Set-Content -Path ($zipPath + '.sha256') -Encoding ASCII

$files = (Get-ChildItem -Path $stage -Recurse -File).Count
$sizeMb = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)

# --- манифест ----------------------------------------------------------------
$manifest = @(
  "Релиз:        $version",
  "Собран:       $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
  "Файлов:       $files",
  "Размер:       $sizeMb МБ",
  "node_modules: $(if ($WithModules) { 'включены' } else { 'не включены (npm ci --omit=dev)' })",
  "SHA256:       $hash"
)
$manifest | Set-Content -Path (Join-Path $OutDir 'last-release.txt') -Encoding UTF8
$manifest | ForEach-Object { Write-Host "  $_" }

Remove-Item $stage -Recurse -Force

Write-Host ""
Write-Host "Готово: $zipPath" -ForegroundColor Green
