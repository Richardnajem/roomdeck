@echo off
setlocal
cd /d "%~dp0"
title RoomDeck bridge (standalone)
if not exist node_modules (
  echo Installing RoomDeck dependencies...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)
:loop
rem Exit code 75 means the bridge updated itself and needs a restart.
node src/server.js %*
set "CODE=%ERRORLEVEL%"
if "%CODE%"=="75" (
  echo.
  echo RoomDeck updated. Restarting bridge...
  timeout /t 1 /nobreak >nul
  goto loop
)
if not "%CODE%"=="0" pause
endlocal
