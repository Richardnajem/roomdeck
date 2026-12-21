@echo off
REM ===========================================================================
REM  RoomDeck - release
REM  bump -> verify -> Android APK -> Windows installer + portable EXE
REM        -> commit + push -> GitHub release with APK and both EXEs attached
REM
REM  Usage:  release.bat [--yes] [--build-only] [--no-publish] [--check] [--help]
REM ===========================================================================
setlocal EnableExtensions
pushd "%~dp0" >nul
title RoomDeck - release
set "NAME=RoomDeck"
set "BRANCH=main"
set "YES=0"
set "BUILDONLY=0"
set "PUBLISH=1"
set "CHECK=0"
if "%~1"=="" goto :args_done
:args
if /i "%~1"=="--yes"        set "YES=1"
if /i "%~1"=="-y"           set "YES=1"
if /i "%~1"=="--build-only" set "BUILDONLY=1"
if /i "%~1"=="--no-publish" set "PUBLISH=0"
if /i "%~1"=="--check"      set "CHECK=1"
if /i "%~1"=="--help"       goto :help
shift
if not "%~1"=="" goto :args
:args_done

for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version" 2^>nul`) do set "VER=%%v"
if not defined VER set "VER=(unknown)"

echo ===============================================================
echo   %NAME%  -  release
echo ===============================================================
echo   version: %VER%
echo   branch : %BRANCH%   publish=%PUBLISH%
echo.

where node >nul 2>nul || goto :no_node
where git  >nul 2>nul || goto :no_git
if "%PUBLISH%"=="1" (
  where gh >nul 2>nul || goto :no_gh
  gh auth status >nul 2>nul || goto :no_gh_auth
)
node -e "const s=require('./package.json').scripts||{};const need=['verify','cap:android','build:exe'];const miss=need.filter(k=>!s[k]);if(miss.length){console.error('missing npm scripts: '+miss.join(', '));process.exit(1)}"
if errorlevel 1 goto :fail

if "%CHECK%"=="1" (
  echo [check] scripts present: verify, cap:android, build:exe
  echo [check] outputs: RoomDeck-^<version^>-debug.apk, release\RoomDeck-^<version^>-x64.exe, release\RoomDeck-Portable-^<version^>.exe
  echo [check] nothing was bumped, built, committed or pushed.
  goto :built
)

if "%BUILDONLY%"=="1" goto :no_bump
call npm version patch --no-git-tag-version >nul
for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set "VER=%%v"
echo      bumped to %VER%
:no_bump

echo.
echo [1/6] verify
call npm run verify
if errorlevel 1 goto :fail

echo.
echo [2/6] Android APK
call npm run cap:android
if errorlevel 1 goto :fail
if not exist "RoomDeck-%VER%-debug.apk" (
  echo [x] RoomDeck-%VER%-debug.apk is missing.
  goto :fail
)

echo.
echo [3/6] Windows installer + portable (release\)
if not exist "release" mkdir "release"
if exist "release\*.exe" del /q "release\*.exe"
if exist "release\*.blockmap" del /q "release\*.blockmap"
call npm run build:exe
if errorlevel 1 goto :fail
if exist "release" (
  echo      installers:
  dir /b "release\*.exe" 2>nul
)

if "%BUILDONLY%"=="1" goto :built

echo.
echo [4/6] commit + push
git rev-parse --is-inside-work-tree >nul 2>nul || goto :no_repo
git status --short
git status --porcelain | findstr /I /C:"/data/" /C:"ud-" /C:"opera-profile" /C:".env" >nul 2>nul
if not errorlevel 1 goto :secret_guard
if "%YES%"=="1" goto :do_push
echo.
set /p OK="Commit and push to origin %BRANCH%? [y/N] "
if /i not "%OK%"=="y" goto :built
:do_push
git add -A
git commit -m "chore(release): %VER%"
if errorlevel 1 echo      (nothing to commit - pushing the current tree)
git push origin %BRANCH%
if errorlevel 1 goto :fail

if "%PUBLISH%"=="0" goto :built

echo.
echo [5/6] GitHub release v%VER% (APK + both EXEs attached)
if not exist "RoomDeck-%VER%-debug.apk" (
  echo [x] RoomDeck-%VER%-debug.apk is missing - the release would go up without it.
  goto :fail
)
if not exist "release\RoomDeck-%VER%-x64.exe" (
  echo [x] release\RoomDeck-%VER%-x64.exe is missing - the release would go up without it.
  goto :fail
)
if not exist "release\RoomDeck-Portable-%VER%.exe" (
  echo [x] release\RoomDeck-Portable-%VER%.exe is missing - the release would go up without it.
  goto :fail
)
gh release view "v%VER%" >nul 2>nul || gh release create "v%VER%" --target %BRANCH% --title "%NAME% %VER%" --notes "%NAME% %VER%. Android: RoomDeck-%VER%-debug.apk. Windows: RoomDeck-%VER%-x64.exe (installer) or RoomDeck-Portable-%VER%.exe."
if errorlevel 1 goto :fail
gh release upload "v%VER%" "RoomDeck-%VER%-debug.apk" "release\RoomDeck-%VER%-x64.exe" "release\RoomDeck-Portable-%VER%.exe" --clobber
if errorlevel 1 goto :fail
echo      release: https://github.com/Richardnajem/roomdeck/releases/tag/v%VER%

:built
echo.
echo ===============================================================
echo   DONE - %NAME% %VER%
if "%BUILDONLY%"=="1" echo   (build only: nothing was committed, pushed or published)
if "%PUBLISH%"=="0" echo   (no-publish: installers were built but no GitHub release was made)
echo ===============================================================
popd >nul
if "%CHECK%"=="1" exit /b 0
if "%YES%"=="1" exit /b 0
pause
exit /b 0

:help
echo Usage: release.bat [--yes] [--build-only] [--no-publish] [--check]
popd >nul
exit /b 0
:no_node
echo [x] Node.js is not on PATH.
goto :fail
:no_git
echo [x] git is not on PATH.
goto :fail
:no_repo
echo [x] This folder is not a git repository - cannot push.
goto :fail
:secret_guard
echo [x] Refusing to commit: client data, a browser profile or an .env is staged.
goto :fail
:no_gh
echo [x] gh (GitHub CLI) is not on PATH - install it, or run with --no-publish.
goto :fail
:no_gh_auth
echo [x] gh is not signed in - run:  gh auth login   (or run with --no-publish)
goto :fail
:fail
echo.
echo [x] RELEASE STOPPED. Fix the error above and re-run.
popd >nul
if "%YES%"=="1" exit /b 1
pause
exit /b 1
