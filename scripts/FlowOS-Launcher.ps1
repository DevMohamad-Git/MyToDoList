param(
  [switch]$Stop,
  [switch]$SetupShortcuts
)

$ErrorActionPreference = 'Stop'

$ProjectDir = Split-Path -Parent $PSScriptRoot
$Port = 5173
$AppUrl = "http://localhost:$Port"
$PidDir = Join-Path $env:LOCALAPPDATA 'FlowOS'
$PidFile = Join-Path $PidDir 'preview.pid'

function Test-PortListening {
  param([int]$TargetPort)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect('localhost', $TargetPort, $null, $null)
    $connected = $async.AsyncWaitHandle.WaitOne(400, $false)
    if ($connected -and $client.Connected) {
      $client.EndConnect($async)
      $client.Close()
      return $true
    }
    $client.Close()
  } catch {
    # Ignore connection failures
  }
  return $false
}

function Test-DistOutdated {
  param([string]$RootDir)
  $distIndex = Join-Path $RootDir 'dist\index.html'
  if (-not (Test-Path $distIndex)) {
    return $true
  }
  $distTime = (Get-Item $distIndex).LastWriteTimeUtc

  $watchFiles = @(
    (Join-Path $RootDir 'index.html'),
    (Join-Path $RootDir 'package.json'),
    (Join-Path $RootDir 'vite.config.ts'),
    (Join-Path $RootDir 'tsconfig.json'),
    (Join-Path $RootDir 'tsconfig.app.json')
  )
  foreach ($f in $watchFiles) {
    if ((Test-Path $f) -and ((Get-Item $f).LastWriteTimeUtc -gt $distTime)) {
      return $true
    }
  }

  foreach ($dirName in @('src', 'public')) {
    $dirPath = Join-Path $RootDir $dirName
    if (Test-Path $dirPath) {
      $newer = Get-ChildItem -Path $dirPath -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTimeUtc -gt $distTime } |
        Select-Object -First 1
      if ($null -ne $newer) {
        return $true
      }
    }
  }
  return $false
}

function Stop-FlowOSPreview {
  $stoppedAny = $false

  if (Test-Path $PidFile) {
    $rawPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($rawPid -match '^\d+$') {
      $procId = [int]$rawPid
      $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
      if ($proc -and $proc.ProcessName -eq 'node') {
        Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
        $stoppedAny = $true
      }
    }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
  }

  try {
    $escapedDir = [Regex]::Escape($ProjectDir)
    $nodeProcs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue
    foreach ($p in $nodeProcs) {
      if ($p.CommandLine -and $p.CommandLine -match 'vite' -and $p.CommandLine -match 'preview' -and $p.CommandLine -match $escapedDir) {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        $stoppedAny = $true
      }
    }
  } catch {
    # Ignore WMI query issues
  }

  return $stoppedAny
}

function Find-Browser {
  $chromeCandidates = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  )
  foreach ($regPath in @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe'
  )) {
    if (Test-Path $regPath) {
      $val = (Get-ItemProperty $regPath -ErrorAction SilentlyContinue).'(default)'
      if ($val) { $chromeCandidates += $val }
    }
  }
  foreach ($candidate in $chromeCandidates) {
    if ($candidate -and (Test-Path $candidate)) {
      return @{ Name = 'Chrome'; Path = $candidate }
    }
  }

  $edgeCandidates = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe')
  )
  foreach ($regPath in @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe'
  )) {
    if (Test-Path $regPath) {
      $val = (Get-ItemProperty $regPath -ErrorAction SilentlyContinue).'(default)'
      if ($val) { $edgeCandidates += $val }
    }
  }
  foreach ($candidate in $edgeCandidates) {
    if ($candidate -and (Test-Path $candidate)) {
      return @{ Name = 'Edge'; Path = $candidate }
    }
  }

  return $null
}

function New-FlowOSShortcut {
  param([string]$ShortcutPath)
  $shell = New-Object -ComObject WScript.Shell
  $sc = $shell.CreateShortcut($ShortcutPath)
  $sc.TargetPath = Join-Path $ProjectDir 'FlowOS.bat'
  $sc.WorkingDirectory = $ProjectDir
  $sc.WindowStyle = 7
  $sc.Description = 'FlowOS - Local-First Productivity OS'
  $sc.Save()
}

if ($Stop) {
  $stopped = Stop-FlowOSPreview
  if ($stopped) {
    Write-Host '[FlowOS] Preview server stopped.' -ForegroundColor Green
  } else {
    Write-Host '[FlowOS] No running FlowOS preview server was found.' -ForegroundColor Yellow
  }
  exit 0
}

if ($SetupShortcuts) {
  $desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'FlowOS.lnk'
  $startupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'FlowOS.lnk'

  Write-Host ''
  Write-Host '=== FlowOS Shortcuts Setup ===' -ForegroundColor Cyan
  Write-Host '  1) Create Desktop shortcut'
  Write-Host '  2) Create Windows Startup shortcut'
  Write-Host '  3) Create BOTH (Desktop + Startup)'
  Write-Host '  4) Remove Desktop & Startup shortcuts'
  Write-Host '  0) Cancel'
  Write-Host ''
  $choice = Read-Host 'Select an option [1-4, 0]'

  switch ($choice) {
    '1' {
      New-FlowOSShortcut -ShortcutPath $desktopLnk
      Write-Host "[FlowOS] Desktop shortcut created: $desktopLnk" -ForegroundColor Green
    }
    '2' {
      New-FlowOSShortcut -ShortcutPath $startupLnk
      Write-Host "[FlowOS] Startup shortcut created: $startupLnk" -ForegroundColor Green
    }
    '3' {
      New-FlowOSShortcut -ShortcutPath $desktopLnk
      New-FlowOSShortcut -ShortcutPath $startupLnk
      Write-Host "[FlowOS] Desktop shortcut created: $desktopLnk" -ForegroundColor Green
      Write-Host "[FlowOS] Startup shortcut created: $startupLnk" -ForegroundColor Green
    }
    '4' {
      if (Test-Path $desktopLnk) { Remove-Item $desktopLnk -Force }
      if (Test-Path $startupLnk) { Remove-Item $startupLnk -Force }
      Write-Host '[FlowOS] Shortcuts removed.' -ForegroundColor Yellow
    }
    default {
      Write-Host '[FlowOS] Cancelled.'
    }
  }
  exit 0
}

# --- Main Launch Flow ---
Set-Location $ProjectDir

if (-not (Test-Path (Join-Path $ProjectDir 'package.json'))) {
  Write-Error "package.json not found in $ProjectDir"
  exit 1
}

$viteBin = Join-Path $ProjectDir 'node_modules\vite\bin\vite.js'
if (-not (Test-Path $viteBin)) {
  Write-Error 'node_modules\vite\bin\vite.js not found. Run npm install first.'
  exit 1
}

if (Test-DistOutdated $ProjectDir) {
  Write-Host '[FlowOS] dist is missing or outdated. Building production bundle...'
  if (Test-Path $PidFile) {
    Stop-FlowOSPreview | Out-Null
  }
  & npm run build
  if ($LASTEXITCODE -ne 0) {
    Write-Error 'Production build failed.'
    exit 1
  }
}

if (-not (Test-PortListening $Port)) {
  if (-not (Test-Path $PidDir)) {
    New-Item -ItemType Directory -Force -Path $PidDir | Out-Null
  }
  $nodeExe = (Get-Command node -ErrorAction Stop).Source
  $proc = Start-Process -FilePath $nodeExe `
    -ArgumentList @("`"$viteBin`"", 'preview', '--port', "$Port", '--strictPort') `
    -WorkingDirectory $ProjectDir `
    -WindowStyle Hidden `
    -PassThru

  Set-Content -Path $PidFile -Value $proc.Id -Encoding ASCII

  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    if ($proc.HasExited) {
      Write-Error "Preview server exited unexpectedly (code $($proc.ExitCode)). Check if port $Port is already in use."
      exit 1
    }
    if (Test-PortListening $Port) {
      $ready = $true
      break
    }
    Start-Sleep -Milliseconds 250
  }

  if (-not $ready) {
    Write-Error "Timed out waiting for http://localhost:$Port."
    exit 1
  }
}

$browser = Find-Browser
if ($null -ne $browser) {
  Start-Process -FilePath $browser.Path -ArgumentList "--app=$AppUrl"
} else {
  Start-Process $AppUrl
}
