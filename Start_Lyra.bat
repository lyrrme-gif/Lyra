@echo off
rem Starts Lyra: the backend first, then the UI once the backend answers.
rem Close a window (or press Ctrl+C in it) to stop that part.

rem Live trace OFF (less CPU). Both windows inherit this.
set LYRA_TRACE=0

set WEBVIEW2_USER_DATA_FOLDER=D:\Projects\Lyra\data\webview
set TEMP=D:\Projects\Lyra\data\tmp
set TMP=D:\Projects\Lyra\data\tmp
if not exist D:\Projects\Lyra\data\tmp mkdir D:\Projects\Lyra\data\tmp

rem The Lyra folder: the one that contains engine\ and desktop\
set LYRA_ROOT=D:\Projects\Lyra

rem The backend is started from the Lyra folder as a Python package (python -m engine.core.main).
start "Lyra Backend" cmd /k "cd /d %LYRA_ROOT% && call engine\venv\Scripts\activate.bat && python -m engine.core.main"

echo Waiting for the Lyra backend to start...
set /a tries=0
:wait
curl -s -f -m 2 http://127.0.0.1:8765/health >nul 2>&1
if not errorlevel 1 goto ready
set /a tries+=1
if %tries% geq 180 goto timeout
timeout /t 1 /nobreak >nul
goto wait

:timeout
echo The backend did not answer after 3 minutes. Check the "Lyra Backend" window for errors.
pause
exit /b 1

:ready
echo Backend is running. Starting the UI...
start "Lyra UI" cmd /k "cd /d %LYRA_ROOT%\desktop && npm run tauri:dev"
