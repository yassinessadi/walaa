@echo off
title Walaa setup
cd /d "%~dp0"
echo.
echo  Walaa setup
echo  ===========
echo.

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY (
  echo  Python is not installed.
  echo  Install Python 3.11 or newer from https://www.python.org/downloads/
  echo  and tick "Add python.exe to PATH" in the installer. Then double-click setup.bat again.
  echo.
  pause
  exit /b 1
)
for /f "delims=" %%v in ('%PY% --version') do echo  %%v found.

if not exist ".venv\Scripts\python.exe" (
  echo.
  echo  Creating a virtual environment in .venv ...
  %PY% -m venv .venv
  if errorlevel 1 (
    echo  Couldn't create the virtual environment. See the messages above.
    pause
    exit /b 1
  )
)

echo.
echo  Installing packages...
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
  echo  Installing packages failed. See the messages above.
  pause
  exit /b 1
)

echo.
echo  Installing the Playwright browser (a backup if Chrome can't be used)...
".venv\Scripts\python.exe" -m playwright install chromium

echo.
echo  Building the Walaa app (needs Node.js; skipped if it isn't installed)...
where npm >nul 2>nul
if errorlevel 1 (
  echo  Node.js wasn't found: the app at /app is skipped (the classic dashboard still works). Install it from https://nodejs.org and run setup again.
) else (
  pushd frontend
  call npm ci --no-audit --no-fund
  call npm run build
  popd
)

rem Called by start.bat: Walaa starts next, nothing more to say or open.
if /i "%~1"=="--from-start" exit /b 0

echo.
echo  Done. Opening the project in VS Code...
where code >nul 2>nul
if errorlevel 1 (
  echo  VS Code's "code" command wasn't found. Open VS Code and use File, Open Folder, then pick this folder:
  echo  %cd%
) else (
  start "" code "%cd%" "%cd%\README.md"
)

echo.
echo  Next:
echo   1. In Chrome open chrome://extensions , turn on Developer mode, Load unpacked, pick the "extension" folder.
echo   2. Double-click start.bat: it starts Walaa and opens it in your browser.
echo      (Or in a terminal: python -m walaa server . It builds the app again by itself when its code changed.)
echo.
pause
