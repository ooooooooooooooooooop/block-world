@echo off
chcp 65001 >nul
node "%~dp0..\方块长沙\scripts\start.mjs" --directory "%~dp0." --port 4174 %*
if errorlevel 1 pause
