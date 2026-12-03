@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not defined PORT set "PORT=0"
if not exist "%~dp0comic-studio.exe" (
    echo Comic Studio executable not found. Extract the entire ZIP before starting.
    pause
    exit /b 1
)
"%~dp0comic-studio.exe" --open
set "studio_status=%errorlevel%"
if not "%studio_status%"=="0" pause
exit /b %studio_status%
