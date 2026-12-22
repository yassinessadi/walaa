@echo off
title Walaa in Docker
cd /d "%~dp0"
echo.
echo  Walaa in Docker
echo  ===============
echo.

where docker >nul 2>nul
if errorlevel 1 (
  echo  Docker is not installed.
  echo  Install Docker Desktop from https://www.docker.com/products/docker-desktop/
  echo  start it, then double-click docker-setup.bat again.
  echo.
  pause
  exit /b 1
)
docker info >nul 2>nul
if errorlevel 1 (
  echo  Docker is installed but not running. Start Docker Desktop, wait until it says
  echo  "Engine running", then double-click docker-setup.bat again.
  echo.
  pause
  exit /b 1
)

rem The first time: .env from .env.example, with a long random secret for SearXNG.
if not exist ".env" (
  copy /y ".env.example" ".env" >nul
  echo  Made .env from .env.example. Your keys can go in it later ^(see the comments inside^).
)
powershell -NoProfile -Command ^
  "$f = '.env'; $t = [IO.File]::ReadAllText($f);" ^
  "if ($t -match '(?m)^SEARXNG_SECRET=(change-me)?\s*$') {" ^
  "  $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b);" ^
  "  $s = -join ($b | ForEach-Object { $_.ToString('x2') });" ^
  "  $t = $t -replace '(?m)^SEARXNG_SECRET=.*$', ('SEARXNG_SECRET=' + $s);" ^
  "  [IO.File]::WriteAllText($f, $t, (New-Object Text.UTF8Encoding $false));" ^
  "  Write-Host '  Put a new random SEARXNG_SECRET in .env.' }"
if errorlevel 1 (
  echo  Couldn't write .env. See the messages above.
  pause
  exit /b 1
)

echo.
echo  Building and starting Walaa and SearXNG. The first time takes a few minutes...
echo.
rem In a OneDrive folder some files are "placeholders" that Docker can't read
rem ("invalid file request"): then the image is built from a clean copy that git makes.
set "BUILT="
echo %CD% | find /i "OneDrive" >nul
if not errorlevel 1 (
  where git >nul 2>nul
  if not errorlevel 1 if exist ".git" (
    echo  This folder is in OneDrive: building from the files saved in git.
    git archive --format=tar HEAD | docker build -t walaa:0.2.0 -
    if errorlevel 1 (
      echo  The build didn't work. See the messages above.
      pause
      exit /b 1
    )
    set "BUILT=1"
  )
)
if defined BUILT (
  docker compose up -d
) else (
  docker compose up -d --build
)
if errorlevel 1 (
  echo.
  echo  Docker couldn't start Walaa. See the messages above.
  pause
  exit /b 1
)

echo.
echo  Waiting for Walaa to answer...
powershell -NoProfile -Command ^
  "for ($i = 0; $i -lt 60; $i++) { try { Invoke-WebRequest -UseBasicParsing http://localhost:4317/health -TimeoutSec 2 | Out-Null; exit 0 } catch { Start-Sleep 2 } }; exit 1"
if errorlevel 1 (
  echo  Walaa is still starting. Look with: docker compose logs walaa
) else (
  echo  Walaa is running: http://localhost:4317
  start "" http://localhost:4317
)
echo.
echo  Stop it with:     docker compose down
echo  Update it with:   docker-setup.bat again ^(your data stays in the walaa-data volume^)
echo.
pause
