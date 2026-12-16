@echo off
setlocal EnableExtensions EnableDelayedExpansion
title PCS SUPER BOT - Chromium Launcher

set "BOT_DIR=C:\PCS-BOT"
set "BOT_PORT=8501"
set "BOT_URL=http://127.0.0.1:%BOT_PORT%"
set "REPO_RAW=https://raw.githubusercontent.com/padmakarshinde043-byte/PCS-BOT/main"

if not exist "%BOT_DIR%" mkdir "%BOT_DIR%"
cd /d "%BOT_DIR%"

echo ========================================================
echo   PCS SUPER BOT - Auto Update ^& Chromium Launcher
echo ========================================================
echo.

echo [1/4] Checking for latest update from GitHub...
curl -fsSL --connect-timeout 6 "%REPO_RAW%/pcs_super_bot.py" -o "pcs_super_bot.py.tmp" >nul 2>&1
if %errorlevel%==0 (
    move /Y "pcs_super_bot.py.tmp" "pcs_super_bot.py" >nul
    echo       Updated pcs_super_bot.py
) else (
    if exist "pcs_super_bot.py.tmp" del /f /q "pcs_super_bot.py.tmp" >nul 2>&1
    echo       Offline or unchanged - using local pcs_super_bot.py
)

curl -fsSL --connect-timeout 6 "%REPO_RAW%/requirements.txt" -o "requirements.txt.tmp" >nul 2>&1
if %errorlevel%==0 (
    move /Y "requirements.txt.tmp" "requirements.txt" >nul
) else (
    if exist "requirements.txt.tmp" del /f /q "requirements.txt.tmp" >nul 2>&1
)

if not exist "pcs_super_bot.py" (
    echo [ERROR] pcs_super_bot.py not found in %BOT_DIR% and download failed.
    echo         Check your internet connection and try again.
    pause
    exit /b 1
)

echo.
echo [2/4] Checking Python and Streamlit...
set "PY_EXE="

if exist "%BOT_DIR%\venv\Scripts\python.exe" (
    "%BOT_DIR%\venv\Scripts\python.exe" -m streamlit --version >nul 2>&1
    if !errorlevel!==0 set "PY_EXE=%BOT_DIR%\venv\Scripts\python.exe"
)

if not defined PY_EXE (
    for /f "delims=" %%P in ('where python 2^>nul') do (
        if not defined PY_EXE (
            "%%P" -m streamlit --version >nul 2>&1
            if !errorlevel!==0 set "PY_EXE=%%P"
        )
    )
)

if not defined PY_EXE (
    for /f "delims=" %%P in ('where py 2^>nul') do (
        if not defined PY_EXE (
            "%%P" -m streamlit --version >nul 2>&1
            if !errorlevel!==0 set "PY_EXE=%%P"
        )
    )
)

if not defined PY_EXE (
    echo       Streamlit not found. Running one-time automatic setup...
    set "BASE_PY="
    if exist "%BOT_DIR%\venv\Scripts\python.exe" set "BASE_PY=%BOT_DIR%\venv\Scripts\python.exe"
    if not defined BASE_PY (
        for /f "delims=" %%P in ('where python 2^>nul') do (
            if not defined BASE_PY set "BASE_PY=%%P"
        )
    )
    if not defined BASE_PY (
        for /f "delims=" %%P in ('where py 2^>nul') do (
            if not defined BASE_PY set "BASE_PY=%%P"
        )
    )
    if not defined BASE_PY (
        echo [ERROR] Python 3.10+ is not installed on this PC.
        echo         Please install Python from https://www.python.org/downloads/
        echo         and check "Add Python to PATH".
        pause
        exit /b 1
    )

    if not exist "%BOT_DIR%\venv\Scripts\python.exe" (
        echo       Creating virtual environment in %BOT_DIR%\venv ...
        "!BASE_PY!" -m venv "%BOT_DIR%\venv"
    )
    set "PY_EXE=%BOT_DIR%\venv\Scripts\python.exe"
    if not exist "!PY_EXE!" set "PY_EXE=!BASE_PY!"

    echo       Installing Python packages (first time only, 1-2 min)...
    "!PY_EXE!" -m pip install --upgrade pip
    if exist "requirements.txt" (
        "!PY_EXE!" -m pip install -r requirements.txt
    ) else (
        "!PY_EXE!" -m pip install streamlit playwright pandas openpyxl google-genai beautifulsoup4 lxml requests python-dotenv
    )
    echo       Installing lightweight Chromium engine...
    "!PY_EXE!" -m playwright install chromium

    "!PY_EXE!" -m streamlit --version >nul 2>&1
    if !errorlevel! neq 0 (
        echo [ERROR] Streamlit installation failed. Check the messages above.
        pause
        exit /b 1
    )
)
echo       Python ready: %PY_EXE%

echo.
echo [3/4] Locating lightweight Chromium browser...
set "BROWSER_EXE="

if exist "%BOT_DIR%\chromium_path.txt" (
    set /p CUSTOM_BROWSER=<"%BOT_DIR%\chromium_path.txt"
    if exist "!CUSTOM_BROWSER!" set "BROWSER_EXE=!CUSTOM_BROWSER!"
)

REM Priority 1: Standalone Chromium installations
for %%B in (
    "%LOCALAPPDATA%\Chromium\Application\chrome.exe"
    "%PROGRAMFILES%\Chromium\Application\chrome.exe"
    "%PROGRAMFILES(X86)%\Chromium\Application\chrome.exe"
    "C:\Chromium\chrome.exe"
    "C:\chrome-win\chrome.exe"
    "C:\chrome-win64\chrome.exe"
    "%BOT_DIR%\chromium\chrome.exe"
    "%USERPROFILE%\Desktop\chrome-win\chrome.exe"
    "%USERPROFILE%\Downloads\chrome-win\chrome.exe"
    "%LOCALAPPDATA%\Ungoogled Chromium\Application\chrome.exe"
) do (
    if not defined BROWSER_EXE if exist %%~B set "BROWSER_EXE=%%~B"
)

REM Priority 2: Playwright Chromium (fast & lightweight)
if not defined BROWSER_EXE (
    for /f "delims=" %%D in ('dir /b /ad /o-n "%LOCALAPPDATA%\ms-playwright\chromium-*" 2^>nul') do (
        if not defined BROWSER_EXE if exist "%LOCALAPPDATA%\ms-playwright\%%D\chrome-win64\chrome.exe" set "BROWSER_EXE=%LOCALAPPDATA%\ms-playwright\%%D\chrome-win64\chrome.exe"
        if not defined BROWSER_EXE if exist "%LOCALAPPDATA%\ms-playwright\%%D\chrome-win\chrome.exe" set "BROWSER_EXE=%LOCALAPPDATA%\ms-playwright\%%D\chrome-win\chrome.exe"
    )
)

REM Priority 3: Google Chrome (opens in dedicated new app window)
if not defined BROWSER_EXE (
    for %%B in (
        "%PROGRAMFILES%\Google\Chrome\Application\chrome.exe"
        "%PROGRAMFILES(X86)%\Google\Chrome\Application\chrome.exe"
        "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
    ) do (
        if not defined BROWSER_EXE if exist %%~B set "BROWSER_EXE=%%~B"
    )
)

REM Priority 4: Modern Chromium Edge (never Legacy Edge / IE)
if not defined BROWSER_EXE (
    for %%B in (
        "%PROGRAMFILES(X86)%\Microsoft\Edge\Application\msedge.exe"
        "%PROGRAMFILES%\Microsoft\Edge\Application\msedge.exe"
    ) do (
        if not defined BROWSER_EXE if exist %%~B set "BROWSER_EXE=%%~B"
    )
)

if defined BROWSER_EXE (
    echo       Browser ready: %BROWSER_EXE%
) else (
    echo       Chromium not found - falling back to system default browser.
)

set "PCS_BROWSER_EXE=%BROWSER_EXE%"
set "PCS_BOT_URL=%BOT_URL%"
set "PCS_UI_PROFILE=%BOT_DIR%\.pcs_ui_profile"

REM Check if PCS SUPER BOT is already running on port 8501
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r=Invoke-WebRequest -Uri ($env:PCS_BOT_URL+'/_stcore/health') -UseBasicParsing -TimeoutSec 1; if($r.StatusCode -eq 200){ exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %errorlevel%==0 (
    echo.
    echo [4/4] Bot is already running - opening new Chromium window...
    if defined BROWSER_EXE (
        start "" "%BROWSER_EXE%" --new-window --app="%BOT_URL%" --user-data-dir="%PCS_UI_PROFILE%" --no-first-run --no-default-browser-check --disable-extensions --window-size=1360,860
    ) else (
        start "" "%BOT_URL%"
    )
    timeout /t 2 /nobreak >nul
    exit /b 0
)

echo.
echo [4/4] Starting PCS SUPER BOT (Chromium opens automatically when ready)...
echo       Keep this window open while using the bot. Close it to stop the bot.
echo.

start "" /min powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command "$u=$env:PCS_BOT_URL; $b=$env:PCS_BROWSER_EXE; $p=$env:PCS_UI_PROFILE; for($i=0;$i -lt 90;$i++){ try { $r=Invoke-WebRequest -Uri ($u+'/_stcore/health') -UseBasicParsing -TimeoutSec 2; if($r.StatusCode -eq 200){ break } } catch {}; Start-Sleep -Milliseconds 500 }; if($b -and (Test-Path $b)){ Start-Process -FilePath $b -ArgumentList @('--new-window',('--app='+$u),('--user-data-dir='+$p),'--no-first-run','--no-default-browser-check','--disable-extensions','--window-size=1360,860') } else { Start-Process $u }"

"%PY_EXE%" -m streamlit run pcs_super_bot.py --server.port %BOT_PORT% --server.address 127.0.0.1 --server.headless true --browser.gatherUsageStats false

echo.
echo Bot stopped. Press any key to close this window...
pause >nul
