@echo off
chcp 65001 >nul
title ExileLens - PoE2 Desktop Overlay
echo ====================================================
echo   ExileLens - Path of Exile 2 Desktop Overlay
echo ====================================================
echo.
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [FEHLER] Node.js wurde nicht gefunden.
  echo Bitte installiere Node.js LTS von https://nodejs.org und starte diese Datei erneut.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] Installiere Electron Desktop-Runtime (einmalig)...
  call npm install
  if %ERRORLEVEL% NEQ 0 (
    echo [FEHLER] Installation fehlgeschlagen.
    pause
    exit /b 1
  )
)

echo [2/2] Starte ExileLens Desktop Overlay direkt ueber PoE2...
echo Tipp: Stelle Path of Exile 2 auf "Fenstermodus (Vollbild)" / "Windowed Fullscreen".
call npm start
