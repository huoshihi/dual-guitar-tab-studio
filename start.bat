@echo off
setlocal
cd /d "%~dp0"

echo ========================================================
echo    Dual Guitar TAB Studio
echo ========================================================
echo.

if not exist "backend\.venv\Scripts\python.exe" (
    echo [ERROR] Python venv not found at backend\.venv
    pause
    exit /b 1
)

if not exist "frontend\dist\index.html" (
    echo [INIT] Building frontend bundle...
    pushd frontend
    call npm.cmd run build
    popd
)

netstat -ano | findstr ":8765 " | findstr "LISTENING" >nul
if %errorlevel%==0 (
    echo [INFO] Server is already running at http://127.0.0.1:8765
    echo [INFO] Opening browser...
    start "" "http://127.0.0.1:8765"
    exit /b 0
)

echo [START] Starting backend server at http://127.0.0.1:8765 ...
echo [INFO] Browser will open automatically. Close this window to stop.
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:8765"

cd /d "%~dp0backend"
".venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8765
pause
