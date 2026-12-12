param(
  [switch]$Stop,
  [switch]$SetupShortcuts
)

$ErrorActionPreference = 'Stop'

$ProjectDir = Split-Path -Parent $PSScriptRoot
$Port = 5173
$AppUrl = "http://localhost:$Port"
$HealthUrl = "$AppUrl/api/health"
$StateDir = Join-Path $env:LOCALAPPDATA 'FlowOS'
$ServerPidFile = Join-Path $StateDir 'server.pid'
$LegacyPidFile = Join-Path $StateDir 'preview.pid'
$ServerLogFile = Join-Path $StateDir 'server.log'
$ServerEntry = Join-Path $ProjectDir 'server\index.mjs'
$ViteBin = Join-Path $ProjectDir 'node_modules\vite\bin\vite.js'

function Test-PortOnHost {
  param([string]$TargetHost, [int]$TargetPort)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect($TargetHost, $TargetPort, $null, $null)
    $connected = $async.AsyncWaitHandle.WaitOne(350, $false)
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

function Test-PortListening {
  param([int]$TargetPort)
  return (Test-PortOnHost -TargetHost '127.0.0.1' -TargetPort $TargetPort) -or
         (Test-PortOnHost -TargetHost '::1' -TargetPort $TargetPort)
}

function Test-ServerHealth {
  try {
    $resp = Invoke-RestMethod -Uri $HealthUrl -Method Get -TimeoutSec 2 -ErrorAction Stop
    return ($null -ne $resp -and $resp.ok -eq $true)
  } catch {
    return $false
  }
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

function Stop-PidFileProcess {
  param([string]$Path)
  $stopped = $false
  if (Test-Path $Path) {
    $rawPid = (Get-Content $Path -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($rawPid -match '^\d+$') {
      $procId = [int]$rawPid
      $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
      if ($proc -and $proc.ProcessName -eq 'node') {
        Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
        $stopped = $true
      }
    }
    Remove-Item $Path -Force -ErrorAction SilentlyContinue
  }
  return $stopped
}

function Stop-FlowOSServer {
  $stoppedAny = $false

  if (Stop-PidFileProcess -Path $ServerPidFile) { $stoppedAny = $true }
  if (Stop-PidFileProcess -Path $LegacyPidFile) { $stoppedAny = $true }

  try {
    $escapedDir = [Regex]::Escape($ProjectDir)
    $nodeProcs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue
    foreach ($p in $nodeProcs) {
      if (-not $p.CommandLine) { continue }
      $isProjectProc = $p.CommandLine -match $escapedDir
      $isFlowServer = $p.CommandLine -match 'server[\\/]index\.mjs'
      $isVitePreview = ($p.CommandLine -match 'vite') -and ($p.CommandLine -match 'preview')
      if ($isProjectProc -and ($isFlowServer -or $isVitePreview)) {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        $stoppedAny = $true
      }
    }
  } catch {
    # Ignore WMI query issues
  }

  return $stoppedAny
}

function Start-FlowOSLocalServer {
  param([string]$NodeExe)
  if (-not (Test-Path $ServerEntry)) {
    return $false
  }

  if (-not (Test-Path $StateDir)) {
    New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
  }

  $prevPort = $env:FLOWOS_PORT
  $prevPidFile = $env:FLOWOS_PID_FILE
  try {
    $env:FLOWOS_PORT = "$Port"
    $env:FLOWOS_PID_FILE = $ServerPidFile

    $proc = Start-Process -FilePath $NodeExe `
      -ArgumentList @("`"$ServerEntry`"") `
      -WorkingDirectory $ProjectDir `
      -WindowStyle Hidden `
      -RedirectStandardError $ServerLogFile `
      -PassThru
  } finally {
    if ($null -eq $prevPort) { Remove-Item Env:FLOWOS_PORT -ErrorAction SilentlyContinue } else { $env:FLOWOS_PORT = $prevPort }
    if ($null -eq $prevPidFile) { Remove-Item Env:FLOWOS_PID_FILE -ErrorAction SilentlyContinue } else { $env:FLOWOS_PID_FILE = $prevPidFile }
  }

  Set-Content -Path $ServerPidFile -Value $proc.Id -Encoding ASCII

  for ($i = 0; $i -lt 60; $i++) {
    if ($proc.HasExited) {
      Remove-Item $ServerPidFile -Force -ErrorAction SilentlyContinue
      return $false
    }
    if (Test-ServerHealth) {
      return $true
    }
    Start-Sleep -Milliseconds 250
  }

  try {
    if (-not $proc.HasExited) {
      Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
  } catch {
    # Ignore cleanup error
  }
  Remove-Item $ServerPidFile -Force -ErrorAction SilentlyContinue
  return $false
}

function Start-FlowOSVitePreviewFallback {
  param([string]$NodeExe)
  if (-not (Test-Path $ViteBin)) {
    Write-Error 'node_modules\vite\bin\vite.js not found. Run npm install first.'
    exit 1
  }

  if (-not (Test-Path $StateDir)) {
    New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
  }

  $proc = Start-Process -FilePath $NodeExe `
    -ArgumentList @("`"$ViteBin`"", 'preview', '--port', "$Port", '--strictPort') `
    -WorkingDirectory $ProjectDir `
    -WindowStyle Hidden `
    -PassThru

  Set-Content -Path $LegacyPidFile -Value $proc.Id -Encoding ASCII

  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    if ($proc.HasExited) {
      Remove-Item $LegacyPidFile -Force -ErrorAction SilentlyContinue
      Write-Error "Fallback preview server exited unexpectedly (code $($proc.ExitCode)). Check if port $Port is already in use."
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
  $stopped = Stop-FlowOSServer
  if ($stopped) {
    Write-Host '[FlowOS] Local server stopped.' -ForegroundColor Green
  } else {
    Write-Host '[FlowOS] No running FlowOS server was found.' -ForegroundColor Yellow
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

$mutex = New-Object System.Threading.Mutex($false, 'Local\FlowOS_Launcher_Mutex')
$mutexAcquired = $false
try {
  $mutexAcquired = $mutex.WaitOne(15000)
  if (-not $mutexAcquired) {
    Write-Error 'Another FlowOS launcher instance is currently starting. Please wait a moment and try again.'
    exit 1
  }

  if (Test-DistOutdated $ProjectDir) {
    Write-Host '[FlowOS] dist is missing or outdated. Building production bundle...'
    Stop-FlowOSServer | Out-Null
    & npm run build
    if ($LASTEXITCODE -ne 0) {
      Write-Error 'Production build failed.'
      exit 1
    }
  }

  if (-not (Test-PortListening $Port)) {
    # Clean up any stale PID files before starting a fresh instance.
    Remove-Item $ServerPidFile -Force -ErrorAction SilentlyContinue
    Remove-Item $LegacyPidFile -Force -ErrorAction SilentlyContinue

    $nodeExe = (Get-Command node -ErrorAction Stop).Source
    $started = Start-FlowOSLocalServer -NodeExe $nodeExe
    if (-not $started) {
      Write-Host '[FlowOS] Local server failed to start; falling back to vite preview...' -ForegroundColor Yellow
      Start-FlowOSVitePreviewFallback -NodeExe $nodeExe
    }
  }
} finally {
  if ($mutexAcquired) {
    $mutex.ReleaseMutex()
  }
  $mutex.Dispose()
}

$launchStamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$LaunchUrl = "$AppUrl/?launch=$launchStamp"

$browser = Find-Browser
if ($null -ne $browser) {
  Start-Process -FilePath $browser.Path -ArgumentList "--app=$LaunchUrl"
} else {
  Start-Process $LaunchUrl
}
