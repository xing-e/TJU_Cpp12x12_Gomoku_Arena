@echo off
REM Gomoku Arena - start the local server without GomokuArena.exe.
REM Picks the first free port from 4173, so an old copy holding 4173 cannot hijack the page.
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22+ is required. Download it from https://nodejs.org/
  pause
  exit /b 1
)
set "PORT="
for /f "delims=" %%p in ('node "%~dp0launcher\pick-port.js"') do set "PORT=%%p"
if "%PORT%"=="0" (
  echo All ports from 4173 to 4184 are in use.
  echo Stop the old node.exe ^(maybe an older extracted copy^) and try again.
  pause
  exit /b 1
)
start "Gomoku Arena Server" /min cmd /c "set PORT=%PORT%&& node server.js"
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:%PORT%
exit /b 0
