@echo off
title FlowOS Shortcuts
cd /d "%~dp0"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\FlowOS-Launcher.ps1" -SetupShortcuts
echo.
pause
