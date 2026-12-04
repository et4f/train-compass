@echo off
setlocal
cd /d "%~dp0"
set PORT=8812
where node >nul 2>nul
if errorlevel 1 (
  echo [x] Node.js not found. Install Node 18+ first: https://nodejs.org/
  pause
  exit /b 1
)
start "" "http://127.0.0.1:%PORT%/"
node server.mjs %PORT%
pause
