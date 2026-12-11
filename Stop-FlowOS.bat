@echo off
title Stop FlowOS
cd /d "%~dp0"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\FlowOS-Launcher.ps1" -Stop
echo.
pause
