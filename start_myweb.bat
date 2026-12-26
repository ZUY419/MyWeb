@echo off
setlocal
cd /d "%~dp0"
title MyWeb Server

set "HOST=127.0.0.1"
set "PORT=8765"
set "SERVER_SCRIPT=%~dp0server.py"

echo ==========================================
echo   MyWeb Local Server Launcher
echo ==========================================
echo.

rem Safely stop any existing MyWeb server.py process
echo [1/3] Checking for old server.py process...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$procs = Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'python' -and $_.CommandLine -like '*server.py*' }; if ($procs) { foreach ($p in $procs) { Write-Host ('  Stopping PID ' + $p.ProcessId); Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } Start-Sleep -Milliseconds 600 } else { Write-Host '  No old server.py running.' }"

echo.
echo [2/3] Opening browser: http://%HOST%:%PORT%/index/index.html
start "" "http://%HOST%:%PORT%/index/index.html"

:run_server
echo.
echo [3/3] Starting server.py (Press Ctrl+C to stop)...
python "%SERVER_SCRIPT%" --host %HOST% --port %PORT%
set "RC=%errorlevel%"
echo.
echo [Stopped] server.py exited with code %RC%.
choice /C YN /M "Restart server.py now?"
if errorlevel 2 goto end
goto run_server

:end
endlocal
