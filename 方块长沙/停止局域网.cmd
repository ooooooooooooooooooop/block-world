@echo off
chcp 65001 >nul
cd /d "%~dp0"
node scripts\start.mjs --lan --stop %*
if errorlevel 1 pause
