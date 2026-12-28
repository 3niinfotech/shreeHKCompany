@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python is required in PATH to run scripts\deploy.py
  if "%~1"=="" pause
  exit /b 1
)

if not exist ".env.deploy" (
  echo [WARN] .env.deploy not found. Copy deploy.env.example to .env.deploy and set DEPLOY_FTP_PASS.
)

if not "%~1"=="" (
  python "%~dp0scripts\deploy.py" %*
  set "RC=%ERRORLEVEL%"
  exit /b !RC!
)

:menu
cls
echo ============================================================
echo   ShreeHK ERP - Quick Production Deployment
echo ============================================================
echo   [1] Deploy Both (Backend + Frontend)
echo   [2] Deploy Backend Only
echo   [3] Deploy Frontend Only
echo   [4] Pull Latest Dev + Deploy Both
echo   [5] Exit
echo ============================================================
set /p "CHOICE=Select option (1-5): "

if "%CHOICE%"=="1" set "TARGET=all"
if "%CHOICE%"=="2" set "TARGET=backend"
if "%CHOICE%"=="3" set "TARGET=frontend"
if "%CHOICE%"=="4" set "TARGET=pull"
if "%CHOICE%"=="5" exit /b 0

if not defined TARGET (
  echo Invalid choice.
  timeout /t 2 >nul
  goto menu
)

python "%~dp0scripts\deploy.py" %TARGET%
set "RC=%ERRORLEVEL%"
echo.
if "%RC%"=="0" (
  echo [SUCCESS] Deployment finished cleanly.
) else (
  echo [FAILED] Deployment exited with code %RC%.
)
pause
exit /b %RC%
