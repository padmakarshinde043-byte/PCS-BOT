@echo off
setlocal EnableExtensions EnableDelayedExpansion
title PCS SUPER BOT - Chromium Launcher

set "BOT_DIR=C:\PCS-BOT"
set "BOT_PORT=8501"
set "BOT_URL=http://127.0.0.1:%BOT_PORT%"
set "REPO_RAW=https://raw.githubusercontent.com/padmakarshinde043-byte/PCS-BOT/main"

set "PYTHONUTF8=1"
set "PYTHONUNBUFFERED=1"
set "STREAMLIT_SERVER_HEADLESS=true"
set "STREAMLIT_BROWSER_GATHER_USAGE_STATS=false"

if not exist "%BOT_DIR%" mkdir "%BOT_DIR%"
cd /d "%BOT_DIR%"

REM Prevent Streamlit first-run email prompt from blocking startup
if not exist "%USERPROFILE%\.streamlit" mkdir "%USERPROFILE%\.streamlit"
if not exist "%USERPROFILE%\.streamlit\credentials.toml" (
    echo [general]> "%USERPROFILE%\.streamlit\credentials.toml"
    echo email = "">> "%USERPROFILE%\.streamlit\credentials.toml"
)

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
set "BASE_PY="

call :check_py "%BOT_DIR%\venv\Scripts\python.exe"
if defined PY_EXE goto :py_found

call :check_py "%BOT_DIR%\.venv\Scripts\python.exe"
if defined PY_EXE goto :py_found

for /f "delims=" %%P in ('where python 2^>nul') do (
    if not defined PY_EXE call :check_py "%%P"
)
if defined PY_EXE goto :py_found

for /f "delims=" %%D in ('dir /b /ad /o-n "%LOCALAPPDATA%\Programs\Python\Python3*" 2^>nul') do (
    if not defined PY_EXE call :check_py "%LOCALAPPDATA%\Programs\Python\%%D\python.exe"
)
if defined PY_EXE goto :py_found

for /f "delims=" %%D in ('dir /b /ad /o-n "C:\Python3*" 2^>nul') do (
    if not defined PY_EXE call :check_py "C:\%%D\python.exe"
)
if defined PY_EXE goto :py_found

for /f "delims=" %%D in ('dir /b /ad /o-n "%PROGRAMFILES%\Python3*" 2^>nul') do (
    if not defined PY_EXE call :check_py "%PROGRAMFILES%\%%D\python.exe"
)
if defined PY_EXE goto :py_found

call :check_py "%USERPROFILE%\anaconda3\python.exe"
if defined PY_EXE goto :py_found

call :check_py "%USERPROFILE%\miniconda3\python.exe"
if defined PY_EXE goto :py_found

where py >nul 2>&1
if %errorlevel%==0 (
    for /f "delims=" %%P in ('py -c "import sys; print(sys.executable)" 2^>nul') do (
        if not defined PY_EXE call :check_py "%%P"
    )
)
if defined PY_EXE goto :py_found

echo       Streamlit not found. Running one-time automatic setup...
if not defined BASE_PY (
    echo [ERROR] Real Python 3.10+ was not found on this PC.
    echo         Please install Python from https://www.python.org/downloads/
    echo         and check "Add Python to PATH".
    pause
    exit /b 1
)

echo       Using base Python: %BASE_PY%
if not exist "%BOT_DIR%\venv\Scripts\python.exe" (
    echo       Creating virtual environment in %BOT_DIR%\venv ...
    "%BASE_PY%" -m venv "%BOT_DIR%\venv"
)

if exist "%BOT_DIR%\venv\Scripts\python.exe" (
    set "PY_EXE=%BOT_DIR%\venv\Scripts\python.exe"
) else (
    set "PY_EXE=%BASE_PY%"
)

echo       Installing Python packages (first time only, 1-2 min)...
"%PY_EXE%" -m pip install --upgrade pip
if exist "requirements.txt" (
    "%PY_EXE%" -m pip install -r requirements.txt
) else (
    "%PY_EXE%" -m pip install streamlit playwright pandas openpyxl google-genai beautifulsoup4 lxml requests python-dotenv
)
echo       Installing lightweight Chromium engine...
"%PY_EXE%" -m playwright install chromium

"%PY_EXE%" -c "import importlib.util,sys; sys.exit(0 if importlib.util.find_spec('streamlit') else 1)" >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Streamlit installation failed. Check the messages above.
    pause
    exit /b 1
)

:py_found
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
set "PCS_BOT_PORT=%BOT_PORT%"
set "PCS_UI_PROFILE=%BOT_DIR%\.pcs_ui_profile"

REM Proxy-free TCP check if PCS SUPER BOT is already running on port 8501
"%PY_EXE%" -c "import os,socket,sys; s=socket.create_connection(('127.0.0.1',int(os.environ['PCS_BOT_PORT'])),timeout=0.5); s.close(); sys.exit(0)" >nul 2>&1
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

echo import os, time, socket, subprocess, webbrowser > "%BOT_DIR%\.launch_ui.py"
echo port = int(os.environ["PCS_BOT_PORT"]) >> "%BOT_DIR%\.launch_ui.py"
echo u = os.environ["PCS_BOT_URL"] >> "%BOT_DIR%\.launch_ui.py"
echo b = os.environ.get("PCS_BROWSER_EXE", "") >> "%BOT_DIR%\.launch_ui.py"
echo p = os.environ["PCS_UI_PROFILE"] >> "%BOT_DIR%\.launch_ui.py"
echo ready = False >> "%BOT_DIR%\.launch_ui.py"
echo for _ in range(240): >> "%BOT_DIR%\.launch_ui.py"
echo     try: >> "%BOT_DIR%\.launch_ui.py"
echo         s = socket.create_connection(("127.0.0.1", port), timeout=0.5) >> "%BOT_DIR%\.launch_ui.py"
echo         s.close() >> "%BOT_DIR%\.launch_ui.py"
echo         ready = True >> "%BOT_DIR%\.launch_ui.py"
echo         break >> "%BOT_DIR%\.launch_ui.py"
echo     except Exception: >> "%BOT_DIR%\.launch_ui.py"
echo         time.sleep(0.5) >> "%BOT_DIR%\.launch_ui.py"
echo if ready: >> "%BOT_DIR%\.launch_ui.py"
echo     time.sleep(0.6) >> "%BOT_DIR%\.launch_ui.py"
echo     if b and os.path.exists(b): >> "%BOT_DIR%\.launch_ui.py"
echo         print("[UI] Server ready! Opening Chromium window...", flush=True) >> "%BOT_DIR%\.launch_ui.py"
echo         flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) >> "%BOT_DIR%\.launch_ui.py"
echo         subprocess.Popen([b, "--new-window", "--app=" + u, "--user-data-dir=" + p, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--window-size=1360,860"], creationflags=flags) >> "%BOT_DIR%\.launch_ui.py"
echo     else: >> "%BOT_DIR%\.launch_ui.py"
echo         print("[UI] Server ready! Opening default browser...", flush=True) >> "%BOT_DIR%\.launch_ui.py"
echo         webbrowser.open(u) >> "%BOT_DIR%\.launch_ui.py"
echo else: >> "%BOT_DIR%\.launch_ui.py"
echo     print("[UI] Timed out waiting for Streamlit on port " + str(port), flush=True) >> "%BOT_DIR%\.launch_ui.py"

start /B "" "%PY_EXE%" -u "%BOT_DIR%\.launch_ui.py"

"%PY_EXE%" -u -m streamlit run pcs_super_bot.py --server.port %BOT_PORT% --server.address 127.0.0.1 --server.headless true --browser.gatherUsageStats false < nul

echo.
echo Bot stopped. Press any key to close this window...
pause >nul
exit /b 0

:check_py
set "CAND=%~1"
if not defined CAND goto :eof
if not exist "%CAND%" goto :eof
echo "%CAND%" | findstr /I "WindowsApps" >nul
if not errorlevel 1 goto :eof
if not defined BASE_PY set "BASE_PY=%CAND%"
"%CAND%" -c "import importlib.util,sys; sys.exit(0 if importlib.util.find_spec('streamlit') else 1)" >nul 2>&1
if %errorlevel%==0 set "PY_EXE=%CAND%"
goto :eof
