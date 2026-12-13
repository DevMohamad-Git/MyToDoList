param(
  [switch]$Stop,
  [switch]$SetupShortcuts,
  [switch]$NoGui
)

$ErrorActionPreference = 'Stop'

$ProjectDir = Split-Path -Parent $PSScriptRoot
$Port = 5173
$AppUrl = "http://localhost:$Port"
$HealthUrl = "$AppUrl/api/health"
$DefaultDataDir = 'D:\FlowOS-Data'
$StateDir = Join-Path $env:LOCALAPPDATA 'FlowOS'
$ServerPidFile = Join-Path $StateDir 'server.pid'
$LegacyPidFile = Join-Path $StateDir 'preview.pid'
$ServerLogFile = Join-Path $StateDir 'server.log'
$ServerStderrFile = Join-Path $StateDir 'server.stderr.log'
$ServerEntry = Join-Path $ProjectDir 'server\index.mjs'
$DistIndex = Join-Path $ProjectDir 'dist\index.html'
$MaxLogBytes = 1048576

function Write-FlowOSLog {
  param(
    [string]$Message,
    [ValidateSet('INFO', 'WARN', 'ERROR')]
    [string]$Level = 'INFO'
  )
  try {
    if (-not (Test-Path $StateDir)) {
      New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
    }
    if (Test-Path $ServerLogFile) {
      $len = (Get-Item $ServerLogFile -ErrorAction SilentlyContinue).Length
      if ($len -gt $MaxLogBytes) {
        $rotated = "$ServerLogFile.1"
        Remove-Item $rotated -Force -ErrorAction SilentlyContinue
        Move-Item $ServerLogFile $rotated -Force -ErrorAction SilentlyContinue
      }
    }
    $stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
    Add-Content -Path $ServerLogFile -Value "[$stamp] [$Level] $Message" -Encoding UTF8
  } catch {
    # Ignore logging failures
  }
}

function Test-CanShowGui {
  if ($NoGui) { return $false }
  return [Environment]::UserInteractive
}

function Show-FlowOSError {
  param(
    [string]$Message,
    [string]$Title = 'FlowOS - Error'
  )
  Write-FlowOSLog -Level 'ERROR' -Message $Message
  if (Test-CanShowGui) {
    try {
      Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
      [System.Windows.Forms.MessageBox]::Show(
        $Message,
        $Title,
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Error
      ) | Out-Null
      return
    } catch {
      # Fall back to console error below
    }
  }
  Write-Error $Message
}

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

function Get-FlowOSHealth {
  try {
    $resp = Invoke-RestMethod -Uri $HealthUrl -Method Get -TimeoutSec 2 -ErrorAction Stop
    if ($null -ne $resp -and $resp.ok -eq $true -and $resp.service -eq 'flowos-server') {
      return $resp
    }
  } catch {
    # Not FlowOS or not ready yet
  }
  return $null
}

function Test-ServerHealth {
  return ($null -ne (Get-FlowOSHealth))
}

function Resolve-FlowOSDataDirStrict {
  $customRaw = $env:FLOWOS_DATA_DIR
  if ($null -ne $customRaw -and $customRaw.Trim().Length -gt 0) {
    $resolvedCustom = [System.IO.Path]::GetFullPath($customRaw.Trim())
    $customRoot = [System.IO.Path]::GetPathRoot($resolvedCustom)
    if ($customRoot -and -not (Test-Path $customRoot)) {
      $driveLabel = $customRoot.TrimEnd('\')
      Show-FlowOSError -Title 'FlowOS - مسیر داده در دسترس نیست' -Message (
        "درایو ""$driveLabel"" برای مسیر تنظیم‌شده FLOWOS_DATA_DIR وجود ندارد:`n$resolvedCustom`n`nبرنامه به‌صورت خودکار هیچ پوشه یا دیتابیسی روی درایو C: نمی‌سازد.`n`nData drive ""$driveLabel"" does not exist for FLOWOS_DATA_DIR=""$resolvedCustom"". Refusing to fall back to C:."
      )
      exit 1
    }
    return $resolvedCustom
  }

  $defaultRoot = [System.IO.Path]::GetPathRoot($DefaultDataDir)
  if (Test-Path $defaultRoot) {
    return $DefaultDataDir
  }

  # Drive D: is missing and FLOWOS_DATA_DIR is not set -> NEVER create anything on C: automatically.
  if (-not (Test-CanShowGui)) {
    Show-FlowOSError -Message (
      "Data drive ""D:"" does not exist for default path ""$DefaultDataDir"". Refusing to fall back to C:. Connect drive D: or set FLOWOS_DATA_DIR explicitly."
    )
    exit 1
  }

  try {
    Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
  } catch {
    Show-FlowOSError -Message "Drive D: is unavailable ($DefaultDataDir) and Windows Forms dialog could not load. Set FLOWOS_DATA_DIR explicitly. Refusing to fall back to C:."
    exit 1
  }

  $promptMsg = @(
    "درایو D: روی این سیستم در دسترس نیست (مسیر پیش‌فرض: $DefaultDataDir)."
    "برای جلوگیری از پر شدن درایو C:، FlowOS به‌صورت خودکار هیچ پوشه یا دیتابیسی روی درایو C: نمی‌سازد."
    ""
    "آیا می‌خواهید مسیر جایگزین را به‌صورت دستی انتخاب و تأیید کنید؟"
    "(با انتخاب No اجرا بدون ساخت هیچ فایلی متوقف می‌شود.)"
    ""
    "Drive D: is not available (default: $DefaultDataDir). FlowOS will NOT create any folder or database on C: automatically."
    "Do you want to explicitly choose and confirm an alternate data folder?"
  ) -join "`n"

  $answer = [System.Windows.Forms.MessageBox]::Show(
    $promptMsg,
    'FlowOS - درایو D: در دسترس نیست / Drive D: Unavailable',
    [System.Windows.Forms.MessageBoxButtons]::YesNo,
    [System.Windows.Forms.MessageBoxIcon]::Warning,
    [System.Windows.Forms.MessageBoxDefaultButton]::Button2
  )

  if ($answer -ne [System.Windows.Forms.DialogResult]::Yes) {
    Write-FlowOSLog -Level 'ERROR' -Message "Drive D: is missing ($DefaultDataDir) and user declined choosing an alternate path. Aborted without writing to C:."
    exit 1
  }

  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
  $dialog.Description = 'پوشه ذخیره‌سازی داده‌های FlowOS را انتخاب کنید / Select folder for FlowOS data'
  $dialog.ShowNewFolderButton = $true
  $pickResult = $dialog.ShowDialog()
  if ($pickResult -ne [System.Windows.Forms.DialogResult]::OK -or [string]::IsNullOrWhiteSpace($dialog.SelectedPath)) {
    Write-FlowOSLog -Level 'ERROR' -Message 'Alternate data folder selection was cancelled. Aborted without writing to C:.'
    exit 1
  }

  $selectedPath = [System.IO.Path]::GetFullPath($dialog.SelectedPath.Trim())
  $leaf = Split-Path -Leaf $selectedPath
  if ($leaf -ieq 'FlowOS-Data') {
    $candidatePath = $selectedPath
  } else {
    $candidatePath = Join-Path $selectedPath 'FlowOS-Data'
  }

  $confirmMsg = @(
    "آیا صریحاً تأیید می‌کنید که داده‌های FlowOS (دیتابیس، پیوست‌ها و بکاپ‌ها) در این مسیر ذخیره شوند؟"
    ""
    "$candidatePath"
    ""
    "Explicitly confirm storing FlowOS data in this folder?"
  ) -join "`n"

  $confirmed = [System.Windows.Forms.MessageBox]::Show(
    $confirmMsg,
    'FlowOS - تأیید مسیر جایگزین / Confirm Alternate Data Path',
    [System.Windows.Forms.MessageBoxButtons]::YesNo,
    [System.Windows.Forms.MessageBoxIcon]::Question,
    [System.Windows.Forms.MessageBoxDefaultButton]::Button2
  )

  if ($confirmed -ne [System.Windows.Forms.DialogResult]::Yes) {
    Write-FlowOSLog -Level 'ERROR' -Message "User cancelled confirmation for alternate path '$candidatePath'. Aborted."
    exit 1
  }

  Write-FlowOSLog -Level 'INFO' -Message "User explicitly confirmed alternate data directory: $candidatePath"
  return $candidatePath
}

function Set-DataDirHiddenIfNew {
  param([string]$DataDirPath)
  # Apply Windows Hidden flag (+h) only without System flag,
  # and avoid re-hiding if the user already initialized & unhid the folder from Settings.
  if (-not (Test-Path $DataDirPath)) { return }
  $dbFile = Join-Path $DataDirPath 'flowos.db'
  if (-not (Test-Path $dbFile)) {
    try {
      & attrib.exe +h "$DataDirPath" | Out-Null
    } catch {
      # Non-fatal; server ensureDataDir also handles +h without +s
    }
  }
}

function Test-IsFlowOSServerProcess {
  param([int]$ProcessId)
  $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if (-not $proc -or $proc.ProcessName -ne 'node') {
    return $false
  }
  try {
    $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessId" -ErrorAction Stop
    if ($null -eq $cim) { return $false }
    if (-not $cim.CommandLine) { return $true }
    $escapedDir = [Regex]::Escape($ProjectDir)
    $isProjectProc = $cim.CommandLine -match $escapedDir
    $isFlowServer = $cim.CommandLine -match 'server[\\/]index\.mjs'
    return ($isProjectProc -and $isFlowServer)
  } catch {
    # If WMI is unavailable, trust the PID read directly from FlowOS server.pid
    return $true
  }
}

function Stop-PidFileProcess {
  param([string]$Path)
  $stopped = $false
  if (Test-Path $Path) {
    $rawPid = (Get-Content $Path -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($rawPid -match '^\d+$') {
      $procId = [int]$rawPid
      if (Test-IsFlowOSServerProcess -ProcessId $procId) {
        Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
        try {
          Wait-Process -Id $procId -Timeout 5 -ErrorAction SilentlyContinue
        } catch {
          # Ignore timeout/already-exited
        }
        $stopped = $true
      }
    }
    Remove-Item $Path -Force -ErrorAction SilentlyContinue
  }
  return $stopped
}

function Clear-StaleDataDirLock {
  param([string]$TargetDataDir)
  if ([string]::IsNullOrWhiteSpace($TargetDataDir)) { return }
  $root = [System.IO.Path]::GetPathRoot($TargetDataDir)
  if ($root -and -not (Test-Path $root)) { return }
  $lockFile = Join-Path $TargetDataDir '.flowos.lock'
  if (-not (Test-Path $lockFile)) { return }
  try {
    $lockObj = Get-Content $lockFile -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    $lockPid = [int]$lockObj.pid
    if ($lockPid -gt 0) {
      $alive = Get-Process -Id $lockPid -ErrorAction SilentlyContinue
      if ($null -eq $alive) {
        Remove-Item $lockFile -Force -ErrorAction SilentlyContinue
      }
    } else {
      Remove-Item $lockFile -Force -ErrorAction SilentlyContinue
    }
  } catch {
    Remove-Item $lockFile -Force -ErrorAction SilentlyContinue
  }
}

function Stop-FlowOSServer {
  $stoppedAny = $false
  $runningDataDir = $null
  $health = Get-FlowOSHealth
  if ($null -ne $health -and $health.dataDir) {
    $runningDataDir = [string]$health.dataDir
  }

  if (Stop-PidFileProcess -Path $ServerPidFile) { $stoppedAny = $true }
  if (Stop-PidFileProcess -Path $LegacyPidFile) { $stoppedAny = $true }

  try {
    $escapedDir = [Regex]::Escape($ProjectDir)
    $nodeProcs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue
    foreach ($p in $nodeProcs) {
      if (-not $p.CommandLine) { continue }
      $isProjectProc = $p.CommandLine -match $escapedDir
      $isFlowServer = $p.CommandLine -match 'server[\\/]index\.mjs'
      if ($isProjectProc -and $isFlowServer) {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        try {
          Wait-Process -Id $p.ProcessId -Timeout 5 -ErrorAction SilentlyContinue
        } catch {
          # Ignore already exited
        }
        $stoppedAny = $true
      }
    }
  } catch {
    # Ignore WMI query issues
  }

  if ($runningDataDir) {
    Clear-StaleDataDirLock -TargetDataDir $runningDataDir
  }
  $candidateDataDir = if ($env:FLOWOS_DATA_DIR -and $env:FLOWOS_DATA_DIR.Trim()) {
    $env:FLOWOS_DATA_DIR.Trim()
  } else {
    $DefaultDataDir
  }
  Clear-StaleDataDirLock -TargetDataDir $candidateDataDir

  if ($stoppedAny) {
    Write-FlowOSLog -Level 'INFO' -Message 'FlowOS local server stopped via -Stop.'
  }
  return $stoppedAny
}

function Start-FlowOSLocalServer {
  param(
    [string]$NodeExe,
    [string]$ResolvedDataDir
  )
  if (-not (Test-Path $ServerEntry)) {
    Show-FlowOSError -Message "Server entrypoint not found: $ServerEntry"
    return $false
  }

  if (-not (Test-Path $StateDir)) {
    New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
  }

  Remove-Item $ServerStderrFile -Force -ErrorAction SilentlyContinue

  $prevPort = $env:FLOWOS_PORT
  $prevPidFile = $env:FLOWOS_PID_FILE
  $prevLogFile = $env:FLOWOS_LOG_FILE
  $prevDataDir = $env:FLOWOS_DATA_DIR
  try {
    $env:FLOWOS_PORT = "$Port"
    $env:FLOWOS_PID_FILE = $ServerPidFile
    $env:FLOWOS_LOG_FILE = $ServerLogFile
    $env:FLOWOS_DATA_DIR = $ResolvedDataDir

    $proc = Start-Process -FilePath $NodeExe `
      -ArgumentList @("`"$ServerEntry`"") `
      -WorkingDirectory $ProjectDir `
      -WindowStyle Hidden `
      -RedirectStandardError $ServerStderrFile `
      -PassThru
  } finally {
    if ($null -eq $prevPort) { Remove-Item Env:FLOWOS_PORT -ErrorAction SilentlyContinue } else { $env:FLOWOS_PORT = $prevPort }
    if ($null -eq $prevPidFile) { Remove-Item Env:FLOWOS_PID_FILE -ErrorAction SilentlyContinue } else { $env:FLOWOS_PID_FILE = $prevPidFile }
    if ($null -eq $prevLogFile) { Remove-Item Env:FLOWOS_LOG_FILE -ErrorAction SilentlyContinue } else { $env:FLOWOS_LOG_FILE = $prevLogFile }
    if ($null -eq $prevDataDir) { Remove-Item Env:FLOWOS_DATA_DIR -ErrorAction SilentlyContinue } else { $env:FLOWOS_DATA_DIR = $prevDataDir }
  }

  for ($i = 0; $i -lt 60; $i++) {
    if ($proc.HasExited) {
      Remove-Item $ServerPidFile -Force -ErrorAction SilentlyContinue
      $stderrDetails = ''
      if (Test-Path $ServerStderrFile) {
        $stderrDetails = (Get-Content $ServerStderrFile -Raw -ErrorAction SilentlyContinue)
        if ($stderrDetails) { $stderrDetails = $stderrDetails.Trim() }
      }
      if ($stderrDetails) {
        Write-FlowOSLog -Level 'ERROR' -Message "Server stderr: $stderrDetails"
      }
      $errDetailText = if ($stderrDetails) { "`n`n$stderrDetails" } else { '' }
      Show-FlowOSError -Title 'FlowOS - خطا در اجرای سرور محلی' -Message (
        "سرور محلی FlowOS نتوانست اجرا شود (کد خروج $($proc.ExitCode)). جزئیات در فایل لاگ ذخیره شد:`n$ServerLogFile$errDetailText"
      )
      return $false
    }
    if (Test-ServerHealth) {
      if (-not (Test-Path $ServerPidFile)) {
        Set-Content -Path $ServerPidFile -Value $proc.Id -Encoding ASCII
      }
      Set-DataDirHiddenIfNew -DataDirPath $ResolvedDataDir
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
  Show-FlowOSError -Title 'FlowOS - خطای زمان انتظار سرور' -Message (
    "زمان انتظار برای آماده شدن سرور محلی روی $HealthUrl به پایان رسید. فایل لاگ را بررسی کنید:`n$ServerLogFile"
  )
  return $false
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
      if ($val) { $chromeCandidates += $val.Trim().Trim('"') }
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
      if ($val) { $edgeCandidates += $val.Trim().Trim('"') }
    }
  }
  foreach ($candidate in $edgeCandidates) {
    if ($candidate -and (Test-Path $candidate)) {
      return @{ Name = 'Edge'; Path = $candidate }
    }
  }

  return $null
}

function Focus-ExistingFlowOSWindow {
  try {
    if (-not ('FlowOSWin32WindowHelper' -as [type])) {
      Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class FlowOSWin32WindowHelper {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);

  public static IntPtr FindStandaloneFlowOSWindow(out string matchedTitle) {
    IntPtr found = IntPtr.Zero;
    string foundTitle = null;

    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return true;

      var sb = new StringBuilder(len + 1);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString().Trim();
      if (string.IsNullOrEmpty(title)) return true;

      // Never match normal browser tabs (e.g. "... FlowOS ... - Google Chrome").
      if (title.EndsWith(" - Google Chrome", StringComparison.OrdinalIgnoreCase) ||
          title.EndsWith(" - Microsoft Edge", StringComparison.OrdinalIgnoreCase)) {
        return true;
      }

      // Match only genuine FlowOS standalone app window titles ("FlowOS" or "... | FlowOS").
      bool isFlowTitle = string.Equals(title, "FlowOS", StringComparison.Ordinal) ||
                         title.EndsWith(" | FlowOS", StringComparison.Ordinal);
      if (!isFlowTitle) return true;

      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid == 0) return true;

      try {
        string procName = Process.GetProcessById((int)pid).ProcessName;
        if (!string.Equals(procName, "chrome", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(procName, "msedge", StringComparison.OrdinalIgnoreCase)) {
          return true;
        }
      } catch {
        return true;
      }

      found = hWnd;
      foundTitle = title;
      return false;
    }, IntPtr.Zero);

    matchedTitle = foundTitle;
    return found;
  }
}
'@ -ErrorAction Stop
    }

    $matchedTitle = $null
    $hwnd = [FlowOSWin32WindowHelper]::FindStandaloneFlowOSWindow([ref]$matchedTitle)
    if ($hwnd -eq [IntPtr]::Zero) {
      return $false
    }

    if ([FlowOSWin32WindowHelper]::IsIconic($hwnd)) {
      [FlowOSWin32WindowHelper]::ShowWindow($hwnd, 9) | Out-Null
    } else {
      [FlowOSWin32WindowHelper]::ShowWindow($hwnd, 5) | Out-Null
    }
    [FlowOSWin32WindowHelper]::SetForegroundWindow($hwnd) | Out-Null
    Write-FlowOSLog -Level 'INFO' -Message "Focused existing FlowOS standalone window ('$matchedTitle', hwnd=$hwnd)."
    return $true
  } catch {
    Write-FlowOSLog -Level 'WARN' -Message "Could not inspect/focus existing FlowOS window: $($_.Exception.Message)"
    return $false
  }
}

function Open-OrFocusFlowOSBrowser {
  param(
    [string]$Url,
    [switch]$AllowFocusExisting
  )
  if ($AllowFocusExisting -and (Focus-ExistingFlowOSWindow)) {
    return
  }

  $browser = Find-Browser
  if ($null -ne $browser) {
    Write-FlowOSLog -Level 'INFO' -Message "Launching $($browser.Name) standalone window: $($browser.Path) --app=$Url"
    try {
      Start-Process -FilePath $browser.Path -ArgumentList @("--app=$Url") -WindowStyle Normal -ErrorAction Stop | Out-Null
      return
    } catch {
      Write-FlowOSLog -Level 'WARN' -Message "Failed to launch $($browser.Name) standalone window ($($_.Exception.Message)); falling back to default browser."
    }
  } else {
    Write-FlowOSLog -Level 'INFO' -Message "Chrome/Edge not found; falling back to default browser for $Url."
  }

  try {
    Start-Process -FilePath $Url -WindowStyle Normal -ErrorAction Stop | Out-Null
  } catch {
    $errMsg = "خطا در باز کردن پنجره مرورگر برای $Url`n`nFailed to open browser window for $Url`: $($_.Exception.Message)"
    Show-FlowOSError -Title 'FlowOS - خطا در باز کردن مرورگر' -Message $errMsg
    exit 1
  }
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
    Write-Host '[FlowOS] Local server stopped cleanly.' -ForegroundColor Green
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
  Show-FlowOSError -Message "package.json not found in $ProjectDir"
  exit 1
}

$mutex = New-Object System.Threading.Mutex($false, 'Local\FlowOS_Launcher_Mutex')
$mutexAcquired = $false
try {
  $mutexAcquired = $mutex.WaitOne(15000)
  if (-not $mutexAcquired) {
    Show-FlowOSError -Message 'یک نمونه دیگر از راه‌انداز FlowOS در حال اجراست. لطفاً چند لحظه صبر کنید. / Another FlowOS launcher instance is starting.'
    exit 1
  }

  # 1) Single-instance port & /api/health check first: never spawn a second server.
  if (Test-PortListening $Port) {
    $existingHealth = Get-FlowOSHealth
    if ($null -ne $existingHealth) {
      Write-FlowOSLog -Level 'INFO' -Message "FlowOS server already running on $AppUrl (PID $($existingHealth.pid)); opening or focusing standalone window."
      Open-OrFocusFlowOSBrowser -Url $AppUrl -AllowFocusExisting
      exit 0
    }

    Show-FlowOSError -Title 'FlowOS - تداخل پورت 5173' -Message (
      "پورت $Port روی localhost هم‌اکنون توسط برنامه غیرمرتبط دیگری اشغال شده است (پاسخ $HealthUrl متعلق به FlowOS نیست).`nلطفاً برنامه دیگر را ببندید و دوباره تلاش کنید.`n`nPort $Port on localhost is occupied by another application (not FlowOS). Close the conflicting app and retry."
    )
    exit 1
  }

  # 2) Ensure production build exists (do NOT fall back to vite preview).
  if (-not (Test-Path $DistIndex)) {
    Show-FlowOSError -Title 'FlowOS - فایل بیلد برنامه پیدا نشد' -Message (
      "فایل بیلدشده dist/index.html پیدا نشد. لطفاً ابتدا دستور npm run build را در پوشه پروژه اجرا کنید.`n`nBuilt frontend dist/index.html not found. Run 'npm run build' in the project folder first."
    )
    exit 1
  }

  # 3) Validate data directory (default D:\FlowOS-Data). Never auto-create on C:.
  $resolvedDataDir = Resolve-FlowOSDataDirStrict

  # 4) Clean up stale PID/lock files and launch Node server directly (hidden).
  Remove-Item $ServerPidFile -Force -ErrorAction SilentlyContinue
  Remove-Item $LegacyPidFile -Force -ErrorAction SilentlyContinue
  Clear-StaleDataDirLock -TargetDataDir $resolvedDataDir

  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if ($null -eq $nodeCmd) {
    Show-FlowOSError -Message 'Node.js executable ("node") was not found in PATH.'
    exit 1
  }

  $started = Start-FlowOSLocalServer -NodeExe $nodeCmd.Source -ResolvedDataDir $resolvedDataDir
  if (-not $started) {
    exit 1
  }
} finally {
  if ($mutexAcquired) {
    $mutex.ReleaseMutex()
  }
  $mutex.Dispose()
}

Open-OrFocusFlowOSBrowser -Url $AppUrl
exit 0
