@echo off
setlocal
cd /d "%~dp0"
title RoomDeck desktop (dev)
if not exist node_modules (
  echo Installing RoomDeck dependencies...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)
call npm run electron
if errorlevel 1 pause
endlocal
