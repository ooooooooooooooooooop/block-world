@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 请先安装 Node.js，再启动局域网游戏。
  pause
  exit /b 1
)
echo 正在准备当前版本的局域网游戏……
call npm run build
if errorlevel 1 (
  pause
  exit /b 1
)
node scripts\start.mjs --lan %*
if errorlevel 1 (
  pause
) else (
  echo.
  echo ===================================================
  echo 局域网游戏已在后台启动！浏览器已自动打开。
  echo 如需停止服务，可双击运行同目录下的【停止局域网.cmd】。
  echo ===================================================
  pause
)
