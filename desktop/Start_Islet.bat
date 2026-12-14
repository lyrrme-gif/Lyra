@echo off
rem Starts Islet as a desktop window (Tauri). Close the window to stop it.

rem Go to the folder this file is in (%~dp0 = the folder of this .bat); /d also switches the drive if needed.
cd /d "%~dp0"

rem If the tools were never downloaded (no node_modules folder), download them first.
if not exist node_modules (
  rem Tell the user what is happening, because this can take a minute.
  echo First run: installing the tools with npm install...
  rem Download everything listed in package.json.
  call npm install
  rem If the download failed, stop here so the error stays visible.
  if errorlevel 1 goto fail
)

rem Tell the user the window is starting.
echo Starting Islet as a desktop window...

rem Start Tauri: it starts the Vite server (beforeDevCommand in tauri.conf.json) and then opens the window.
call npm run tauri dev
rem The app only returns here when it closes; leave the script.
goto end

rem Label for the error case.
:fail
rem Say what went wrong.
echo Something failed. Read the messages above.
rem Keep the window open so the messages can be read.
pause
rem Leave with an error code.
exit /b 1

rem Label for the normal end.
:end
