param(
  [ValidateSet('install', 'uninstall', 'status', 'restart')]
  [string]$Action = 'status',
  [switch]$ForceStartupFallback,
  [switch]$NoStart
)

$ErrorActionPreference = 'Stop'

$ProjectDir = Split-Path -Parent $PSScriptRoot
$TaskName = 'FlowOS-Local-Server'
$Port = 5173
$AppUrl = "http://localhost:$Port"
$HealthUrl = "$AppUrl/api/health"
$DefaultDataDir = 'D:\FlowOS-Data'
$StateDir = Join-Path $env:LOCALAPPDATA 'FlowOS'
$ServerPidFile = Join-Path $StateDir 'server.pid'
$ServerLogFile = Join-Path $StateDir 'server.log'
$LauncherPs1 = Join-Path $PSScriptRoot 'FlowOS-Launcher.ps1'
$HiddenVbs = Join-Path $PSScriptRoot 'FlowOS-Hidden.vbs'
$ServerEntry = Join-Path $ProjectDir 'server\index.mjs'
$DistIndex = Join-Path $ProjectDir 'dist\index.html'
$StartupDir = [Environment]::GetFolderPath('Startup')
$StartupShortcutPath = Join-Path $StartupDir 'FlowOS-Local-Server.lnk'
$LegacyStartupShortcutPath = Join-Path $StartupDir 'FlowOS.lnk'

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
    # Server is down or non-FlowOS service is listening
  }
  return $null
}

function Assert-DataDriveReady {
  $customRaw = $env:FLOWOS_DATA_DIR
  if ($null -ne $customRaw -and $customRaw.Trim().Length -gt 0) {
    $resolvedCustom = [System.IO.Path]::GetFullPath($customRaw.Trim())
    $customRoot = [System.IO.Path]::GetPathRoot($resolvedCustom)
    if ($customRoot -and -not (Test-Path $customRoot)) {
      $driveLabel = $customRoot.TrimEnd('\')
      throw "Data drive ""$driveLabel"" does not exist for FLOWOS_DATA_DIR=""$resolvedCustom"". Refusing to fall back to C:."
    }
    return $resolvedCustom
  }

  $defaultRoot = [System.IO.Path]::GetPathRoot($DefaultDataDir)
  if (-not (Test-Path $defaultRoot)) {
    throw "Data drive ""D:"" does not exist for default path ""$DefaultDataDir"". Refusing to fall back to C:. Connect drive D: or set FLOWOS_DATA_DIR explicitly."
  }
  return $DefaultDataDir
}

function Get-PowerShellExe {
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  if (Test-Path $psExe) { return $psExe }
  return 'powershell.exe'
}

function Invoke-LauncherScript {
  param([string[]]$ExtraArgs)
  $psExe = Get-PowerShellExe
  $argList = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', $LauncherPs1) + $ExtraArgs
  $proc = Start-Process -FilePath $psExe -ArgumentList $argList -PassThru -WindowStyle Hidden
  while (-not $proc.HasExited) {
    Start-Sleep -Milliseconds 100
  }
  $proc.Refresh()
  if ($null -eq $proc.ExitCode) { return 0 }
  return [int]$proc.ExitCode
}

function Start-FlowOSViaTaskOrLauncher {
  $hasCustomEnv = ($null -ne $env:FLOWOS_DATA_DIR -and $env:FLOWOS_DATA_DIR.Trim().Length -gt 0) -or
                  ($null -ne $env:FLOWOS_PORT -and $env:FLOWOS_PORT.Trim().Length -gt 0)
  $task = Get-FlowOSScheduledTask
  if (-not $hasCustomEnv -and $null -ne $task) {
    try {
      Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
      for ($i = 0; $i -lt 40; $i++) {
        if ($null -ne (Get-FlowOSHealth)) {
          return 0
        }
        Start-Sleep -Milliseconds 250
      }
    } catch {
      # Fall back to direct launcher invocation below
    }
  }
  return (Invoke-LauncherScript -ExtraArgs @('-ServerOnly', '-NoGui'))
}

function Get-FlowOSScheduledTask {
  try {
    return Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
  } catch {
    return $null
  }
}

function Register-FlowOSScheduledTask {
  $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $wscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'
  if (-not (Test-Path $wscriptExe)) {
    throw "wscript.exe was not found at $wscriptExe"
  }

  $taskArg = "//B //Nologo `"$HiddenVbs`""
  $taskAction = New-ScheduledTaskAction -Execute $wscriptExe -Argument $taskArg -WorkingDirectory $ProjectDir
  $taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
  $taskPrincipal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
  $taskSettings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -MultipleInstances IgnoreNew

  Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $taskAction `
    -Trigger $taskTrigger `
    -Principal $taskPrincipal `
    -Settings $taskSettings `
    -Description 'Starts the hidden FlowOS local server on http://localhost:5173 at Windows logon.' `
    -Force | Out-Null
}

function Install-FlowOSStartupShortcut {
  if (-not (Test-Path $StartupDir)) {
    New-Item -ItemType Directory -Force -Path $StartupDir | Out-Null
  }
  $wscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'
  $shell = New-Object -ComObject WScript.Shell
  $sc = $shell.CreateShortcut($StartupShortcutPath)
  $sc.TargetPath = $wscriptExe
  $sc.Arguments = "//B //Nologo `"$HiddenVbs`""
  $sc.WorkingDirectory = $ProjectDir
  $sc.WindowStyle = 7
  $sc.Description = 'FlowOS Local Server (Hidden Autostart)'
  $sc.Save()
}

function Remove-LegacyStartupShortcut {
  if (-not (Test-Path $LegacyStartupShortcutPath)) { return $false }
  try {
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($LegacyStartupShortcutPath)
    $target = [string]$sc.TargetPath
    if ($target -match 'FlowOS\.bat' -or $target.StartsWith($ProjectDir, [System.StringComparison]::OrdinalIgnoreCase)) {
      Remove-Item $LegacyStartupShortcutPath -Force -ErrorAction SilentlyContinue
      return $true
    }
  } catch {
    # Leave unknown shortcut untouched
  }
  return $false
}

function Remove-FlowOSAutostartEntries {
  $removedTask = $false
  $removedShortcut = $false
  $removedLegacy = $false

  $task = Get-FlowOSScheduledTask
  if ($null -ne $task) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop
    $removedTask = $true
  }

  if (Test-Path $StartupShortcutPath) {
    Remove-Item $StartupShortcutPath -Force -ErrorAction Stop
    $removedShortcut = $true
  }

  $removedLegacy = Remove-LegacyStartupShortcut

  return @{
    RemovedTask = $removedTask
    RemovedShortcut = $removedShortcut
    RemovedLegacy = $removedLegacy
  }
}

function Show-FlowOSStatus {
  $task = Get-FlowOSScheduledTask
  $hasStartupShortcut = Test-Path $StartupShortcutPath
  $hasLegacyShortcut = Test-Path $LegacyStartupShortcutPath

  $taskLabel = if ($null -ne $task) { "Installed ($($task.State))" } else { 'Not installed' }
  $shortcutLabel = if ($hasStartupShortcut) { "Installed ($StartupShortcutPath)" } else { 'Not installed' }

  $portBusy = Test-PortListening $Port
  $health = if ($portBusy) { Get-FlowOSHealth } else { $null }

  Write-Host ''
  Write-Host '=== FlowOS Autostart & Server Status ===' -ForegroundColor Cyan
  Write-Host "  Scheduled Task ($TaskName) : $taskLabel"
  Write-Host "  Startup Fallback Shortcut            : $shortcutLabel"
  if ($hasLegacyShortcut) {
    Write-Host "  Legacy Startup Shortcut              : Present ($LegacyStartupShortcutPath)" -ForegroundColor Yellow
  }

  if ($null -ne $health) {
    Write-Host "  Local Server ($AppUrl) : RUNNING" -ForegroundColor Green
    Write-Host "  PID                                  : $($health.pid)"
    Write-Host "  Data Directory                       : $($health.dataDir)"
    Write-Host "  Version                              : $($health.version)"
    Write-Host "  Uptime                               : $($health.uptimeSec)s"
  } elseif ($portBusy) {
    Write-Host "  Local Server ($AppUrl) : PORT CONFLICT (non-FlowOS process on port $Port)" -ForegroundColor Red
  } else {
    Write-Host "  Local Server ($AppUrl) : STOPPED" -ForegroundColor Yellow
  }

  Write-Host "  PID File                             : $ServerPidFile"
  Write-Host "  Log File                             : $ServerLogFile"
  Write-Host ''
}

switch ($Action) {
  'install' {
    if (-not (Test-Path (Join-Path $ProjectDir 'package.json'))) {
      Write-Error "package.json not found in $ProjectDir"
      exit 1
    }
    if (-not (Test-Path $ServerEntry)) {
      Write-Error "Server entrypoint not found: $ServerEntry"
      exit 1
    }
    if (-not (Test-Path $LauncherPs1) -or -not (Test-Path $HiddenVbs)) {
      Write-Error 'FlowOS launcher/hidden scripts are missing in scripts/.'
      exit 1
    }
    if (-not (Test-Path $DistIndex)) {
      Write-Error "Built frontend dist/index.html not found. Run 'npm run build' first."
      exit 1
    }

    try {
      $validatedDataDir = Assert-DataDriveReady
    } catch {
      Write-Error $_.Exception.Message
      exit 1
    }

    $installMethod = ''
    if (-not $ForceStartupFallback) {
      try {
        Register-FlowOSScheduledTask
        if (Test-Path $StartupShortcutPath) {
          Remove-Item $StartupShortcutPath -Force -ErrorAction SilentlyContinue
        }
        $installMethod = "Scheduled Task '$TaskName' (Hidden logon via wscript.exe)"
      } catch {
        Write-Warning "Scheduled Task registration failed ($($_.Exception.Message)); falling back to Windows Startup folder shortcut."
      }
    }

    if (-not $installMethod) {
      Install-FlowOSStartupShortcut
      $installMethod = "Windows Startup Shortcut '$StartupShortcutPath' (Hidden via wscript.exe)"
    }

    $removedLegacy = Remove-LegacyStartupShortcut
    Write-Host "[FlowOS] Autostart installed: $installMethod" -ForegroundColor Green
    Write-Host "[FlowOS] Data directory verified: $validatedDataDir" -ForegroundColor Green
    if ($removedLegacy) {
      Write-Host "[FlowOS] Removed legacy FlowOS.bat startup shortcut: $LegacyStartupShortcutPath" -ForegroundColor Yellow
    }

    if (-not $NoStart) {
      $exitCode = Start-FlowOSViaTaskOrLauncher
      if ($exitCode -ne 0) {
        Write-Error "Failed to start FlowOS local server (exit code $exitCode). Check $ServerLogFile."
        exit $exitCode
      }
    }

    Show-FlowOSStatus
    exit 0
  }

  'uninstall' {
    $removed = Remove-FlowOSAutostartEntries
    $stopExit = Invoke-LauncherScript -ExtraArgs @('-Stop', '-NoGui')

    if ($removed.RemovedTask) {
      Write-Host "[FlowOS] Removed Scheduled Task '$TaskName'." -ForegroundColor Green
    }
    if ($removed.RemovedShortcut) {
      Write-Host "[FlowOS] Removed Startup shortcut '$StartupShortcutPath'." -ForegroundColor Green
    }
    if ($removed.RemovedLegacy) {
      Write-Host "[FlowOS] Removed legacy Startup shortcut '$LegacyStartupShortcutPath'." -ForegroundColor Green
    }
    if (-not $removed.RemovedTask -and -not $removed.RemovedShortcut -and -not $removed.RemovedLegacy) {
      Write-Host '[FlowOS] No Windows autostart entry was installed.' -ForegroundColor Yellow
    }
    if ($stopExit -ne 0) {
      Write-Warning "Server stop returned exit code $stopExit."
    }

    Write-Host '[FlowOS] User data in D:\FlowOS-Data was NOT modified.' -ForegroundColor Cyan
    Show-FlowOSStatus
    exit 0
  }

  'restart' {
    $stopExit = Invoke-LauncherScript -ExtraArgs @('-Stop', '-NoGui')
    if ($stopExit -ne 0) {
      Write-Error "Failed to stop FlowOS local server (exit code $stopExit). Check $ServerLogFile."
      exit $stopExit
    }
    $exitCode = Start-FlowOSViaTaskOrLauncher
    if ($exitCode -ne 0) {
      Write-Error "Failed to restart FlowOS local server (exit code $exitCode). Check $ServerLogFile."
      exit $exitCode
    }
    Show-FlowOSStatus
    exit 0
  }

  'status' {
    Show-FlowOSStatus
    exit 0
  }
}
