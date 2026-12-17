@echo off
setlocal
cd /d "%~dp0"
echo ==================================================
echo   WeChat Tietu Workbench (Community Edition) - by Yogi
echo ==================================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. Please install Node.js 18+ LTS from https://nodejs.org
  pause
  exit /b 1
)
if not exist "node_modules\@resvg\resvg-js" (
  echo [First Run] Installing @resvg/resvg-js via China npmmirror...
  call npm.cmd install --registry=https://registry.npmmirror.com
  if errorlevel 1 (
    echo [ERROR] npm install failed. Please check network and retry.
    pause
    exit /b 1
  )
)
echo [Starting] Opening local workbench in browser...
set OPEN_BROWSER=1
node server.mjs
pause
