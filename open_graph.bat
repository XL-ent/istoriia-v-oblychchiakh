@echo off
cd /d "%~dp0"
set PATH=%LOCALAPPDATA%\Programs\Python\Python312;%PATH%
set PORT=8000

rem 1) Python, if installed (the Windows Store stub does not count)
python -c "import sys" >nul 2>&1
if %errorlevel%==0 (
  start "graph-server" /min python -m http.server %PORT%
  goto open
)

rem 2) Node.js
node -v >nul 2>&1
if %errorlevel%==0 (
  start "graph-server" /min node scripts\serve.js %PORT%
  goto open
)

rem 3) Built-in PowerShell, present on every Windows
start "graph-server" /min powershell -NoProfile -ExecutionPolicy Bypass -File scripts\serve.ps1 -Port %PORT%

:open
timeout /t 2 /nobreak >nul
start "" http://localhost:%PORT%/site/index.html
echo Done. The server runs in the minimized "graph-server" window; close it to stop.
pause
