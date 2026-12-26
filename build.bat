@echo off
rem Build xiaocha-proxy for Windows x64. Requires Node.js 18+.
cd /d %~dp0
call npm install
if errorlevel 1 goto :err
call npm run build:win
if errorlevel 1 goto :err
echo.
echo Done. Output: dist\xiaocha-proxy-win32-x64\
pause
exit /b 0
:err
echo Build failed.
pause
exit /b 1
