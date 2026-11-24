@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Read U00 in the manual.
  pause
  exit /b 1
)
echo Open http://127.0.0.1:4186/ in your browser.
node server.mjs
pause
