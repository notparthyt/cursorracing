@echo off
setlocal
set "APP_ROOT=%~dp0"
set "EDITOR_URL=http://127.0.0.1:3000/tools/pit-lane"

curl.exe --fail --silent "%EDITOR_URL%" >nul 2>&1
if not errorlevel 1 goto open_editor

start "CursorRacing Pit Lane Editor server" /min cmd.exe /d /c "cd /d ""%APP_ROOT%"" && npm run dev -- --hostname 127.0.0.1 --port 3000"

for /l %%i in (1,1,60) do (
  curl.exe --fail --silent "%EDITOR_URL%" >nul 2>&1
  if not errorlevel 1 goto open_editor
  timeout /t 1 /nobreak >nul
)

echo Could not open the pit-lane editor at %EDITOR_URL%.
echo Check the minimized CursorRacing dev-server window for startup errors.
pause
exit /b 1

:open_editor
start "" "%EDITOR_URL%"
exit /b 0
