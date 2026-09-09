@echo off
cd /d "%~dp0"
set PATH=%LOCALAPPDATA%\Programs\Python\Python312;%PATH%

start "" /min python -m http.server 8000

timeout /t 1 /nobreak >nul

start "" http://localhost:8000/site/index.html

echo Done. You can close this window - the server keeps running in the background.
pause
