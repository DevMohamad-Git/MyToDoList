@echo off
title Stop FlowOS
cd /d "%~dp0"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\FlowOS-Launcher.ps1" -Stop
if errorlevel 1 (
  echo.
  echo [FlowOS] Could not stop FlowOS cleanly. See the message above.
)
echo.
pause
