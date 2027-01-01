@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "BACKEND_DIR=%~dp0ShreeHK_BackEnd"
set "FRONTEND_DIR=%~dp0ShreeHK_FrontEnd"

if /i "%~1"=="stop" goto :stop_servers
if /i "%~1"=="--help" goto :usage
if /i "%~1"=="-h" goto :usage

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is required in PATH.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm is required in PATH.
  pause
  exit /b 1
)

if not exist "%BACKEND_DIR%\package.json" (
  echo [ERROR] Backend directory not found: %BACKEND_DIR%
  pause
  exit /b 1
)

if not exist "%FRONTEND_DIR%\package.json" (
  echo [ERROR] Frontend directory not found: %FRONTEND_DIR%
  pause
  exit /b 1
)

if not exist "%BACKEND_DIR%\node_modules" (
  echo [INFO] Installing backend dependencies...
  pushd "%BACKEND_DIR%"
  call npm install
  if errorlevel 1 (
    popd
    echo [ERROR] Backend npm install failed.
    pause
    exit /b 1
  )
  popd
)

if not exist "%FRONTEND_DIR%\node_modules" (
  echo [INFO] Installing frontend dependencies...
  pushd "%FRONTEND_DIR%"
  call npm install
  if errorlevel 1 (
    popd
    echo [ERROR] Frontend npm install failed.
    pause
    exit /b 1
  )
  popd
)

set "MODE=%~1"
if "%MODE%"=="" set "MODE=all"

if /i "%MODE%"=="all" (
  call :start_backend
  call :start_frontend
  goto :summary
)

if /i "%MODE%"=="backend" (
  call :start_backend
  goto :summary
)

if /i "%MODE%"=="frontend" (
  call :start_frontend
  goto :summary
)

echo [ERROR] Unknown option: %MODE%
goto :usage

:start_backend
echo [START] Launching ShreeHK_BackEnd on http://localhost:3500 ...
start "ShreeHK BackEnd (3500)" /D "%BACKEND_DIR%" cmd /k "npm run dev"
exit /b 0

:start_frontend
echo [START] Launching ShreeHK_FrontEnd on http://localhost:5173 ...
start "ShreeHK FrontEnd (5173)" /D "%FRONTEND_DIR%" cmd /k "npm run dev"
exit /b 0

:stop_servers
echo [STOP] Stopping local processes on ports 3500 and 5173...
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3500,5173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue; Write-Host ('Stopped PID ' + $_.OwningProcess + ' on port ' + $_.LocalPort) }"
echo [DONE] Ports 3500 and 5173 cleared.
exit /b 0

:summary
echo.
echo ============================================================
echo   ShreeHK ERP Local Servers Started
echo ============================================================
echo   Backend API : http://localhost:3500
echo   Frontend UI : http://localhost:5173
echo   Stop Both   : start-local.bat stop
echo ============================================================
echo.
timeout /t 3 >nul
exit /b 0

:usage
echo Usage: start-local.bat [all^|backend^|frontend^|stop]
exit /b 0
