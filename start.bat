@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================================
echo    雙吉他練習室 ｜ Dual Guitar TAB Studio
echo ========================================================
echo.

if not exist "backend\.venv\Scripts\python.exe" (
    echo [錯誤] 找不到 Python 虛擬環境 backend\.venv
    pause
    exit /b 1
)

if not exist "frontend\dist\index.html" (
    echo [初始化] 建置前端介面中...
    pushd frontend
    call npm.cmd run build
    popd
)

netstat -ano | findstr ":8765 " | findstr "LISTENING" >nul
if %errorlevel%==0 (
    echo [提示] 伺服器已在 http://127.0.0.1:8765 執行中，直接開啟瀏覽器...
    start http://127.0.0.1:8765
    exit /b 0
)

echo [啟動] 啟動後端伺服器 (http://127.0.0.1:8765) ...
echo [提示] 瀏覽器將自動開啟，關閉此視窗即可停止服務。
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:8765"

cd /d "%~dp0\backend"
".venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8765
pause
