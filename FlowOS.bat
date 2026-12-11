@echo off
title FlowOS
cd /d "%~dp0"

if not exist package.json (
  echo.
  echo [FlowOS] package.json not found in:
  echo     %~dp0
  echo Keep FlowOS.bat inside the MyToDoList project folder.
  echo.
  pause
  exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\FlowOS-Launcher.ps1" %*
if errorlevel 1 (
  echo.
  echo [FlowOS] Could not launch FlowOS. See the error above.
  echo.
  pause
  exit /b 1
)
