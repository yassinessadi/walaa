@echo off
title Walaa
cd /d "%~dp0"
chcp 65001 >nul
set "PYTHONIOENCODING=utf-8"

rem The first time: set Walaa up (Python packages, the browser, the app).
if not exist ".venv\Scripts\python.exe" (
  echo.
  echo  First time: setting Walaa up. This takes a few minutes...
  call setup.bat --from-start
  if errorlevel 1 exit /b 1
)

rem start.bat --stop stops Walaa; start.bat --restart stops it and starts it again.
if /i "%~1"=="--stop" (
  ".venv\Scripts\python.exe" -m walaa stop
  exit /b 0
)
if /i "%~1"=="--restart" (
  ".venv\Scripts\python.exe" -m walaa stop
)

rem Running already? Then just open it.
curl -s -m 2 -o nul http://localhost:4317/health >nul 2>nul
if not errorlevel 1 (
  echo  Walaa is running already: opening it.
  start "" http://localhost:4317/app/
  exit /b 0
)

echo.
echo  Starting Walaa. The app opens in your browser when it is ready.
echo  Keep this window open while you use Walaa; close it (or run start.bat --stop) to stop Walaa.
echo.
".venv\Scripts\python.exe" -m walaa server --open
echo.
echo  Walaa stopped.
pause
