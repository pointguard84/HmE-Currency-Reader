@echo off
chcp 65001 >nul
title ExileLens - Portable EXE Builder
echo ====================================================
echo   ExileLens - Windows .exe bauen
echo ====================================================
echo.
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [FEHLER] Node.js wurde nicht gefunden. Bitte installiere Node.js LTS von https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules" (
  call npm install
)

echo Baue portable Windows .exe in .\dist ...
call npm run build:win
echo.
echo Fertig! Deine ausfuehrbare Datei liegt im Ordner .\dist
pause
