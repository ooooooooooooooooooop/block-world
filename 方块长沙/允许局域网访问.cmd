@echo off
chcp 65001 >nul
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\allow-lan.ps1"
if errorlevel 1 (
  echo 防火墙尚未放行，请允许 Windows 管理员确认后重试。
  pause
  exit /b 1
)
echo 局域网访问已允许，仅用于专用网络和本地子网。
pause
