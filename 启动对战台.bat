@echo off
REM Gomoku Arena - start the local server without GomokuArena.exe.
REM Equivalent to: node server.js  (no SmartScreen prompt for signed-free workflow)
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22+ is required. Download it from https://nodejs.org/
  pause
  exit /b 1
)
start "Gomoku Arena Server" /min cmd /c "node server.js"
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:4173
exit /b 0
