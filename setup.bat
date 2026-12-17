@echo off
setlocal
cd /d "%~dp0"

echo ========================================================
echo    Dual Guitar TAB Studio - One-Click Setup
echo ========================================================
echo.

echo [1/5] Checking prerequisites (Python, Node.js, FFmpeg)...
where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python not found. Please install Python 3.10+ from https://www.python.org/
    pause
    exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js not found. Please install Node.js 18+ from https://nodejs.org/
    pause
    exit /b 1
)

where ffmpeg >nul 2>&1
if errorlevel 1 (
    echo [WARN] FFmpeg not found in PATH!
    echo        Audio conversion and YouTube import require FFmpeg.
    echo        Install via: winget install Gyan.FFmpeg
    echo        Continuing setup anyway...
    echo.
)

echo [2/5] Creating Python virtual environment (backend\.venv)...
if not exist "backend\.venv\Scripts\python.exe" (
    python -m venv "backend\.venv"
    if errorlevel 1 (
        echo [ERROR] Failed to create Python virtual environment.
        pause
        exit /b 1
    )
) else (
    echo       Existing venv found, reusing backend\.venv
)

"backend\.venv\Scripts\python.exe" -m pip install --upgrade pip

echo.
echo [3/5] Installing PyTorch (auto-detecting NVIDIA GPU)...
where nvidia-smi >nul 2>&1
if %errorlevel%==0 (
    echo       NVIDIA GPU detected - installing CUDA 12.4 PyTorch (~2.5 GB)...
    "backend\.venv\Scripts\pip.exe" install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124
) else (
    echo       No NVIDIA GPU detected - installing CPU PyTorch...
    "backend\.venv\Scripts\pip.exe" install torch==2.5.1 torchaudio==2.5.1
)
if errorlevel 1 (
    echo [ERROR] PyTorch installation failed.
    pause
    exit /b 1
)

echo.
echo [4/5] Installing backend audio & AI dependencies...
"backend\.venv\Scripts\pip.exe" install -r "backend\requirements.txt"
if errorlevel 1 (
    echo [ERROR] Backend requirements installation failed.
    pause
    exit /b 1
)

echo.
echo [5/5] Installing and building frontend (React + Vite)...
pushd frontend
call npm.cmd install
if errorlevel 1 (
    popd
    echo [ERROR] npm install failed.
    pause
    exit /b 1
)
call npm.cmd run build
if errorlevel 1 (
    popd
    echo [ERROR] Frontend build failed.
    pause
    exit /b 1
)
popd

echo.
echo ========================================================
echo    Setup complete!
echo    Double-click start.bat to launch Dual Guitar Studio.
echo ========================================================
echo.
pause
