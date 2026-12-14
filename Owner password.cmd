@echo off
powershell.exe -NoProfile -STA -File "%~dp0scripts\owner.ps1"
if errorlevel 1 pause
