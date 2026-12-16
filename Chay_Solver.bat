@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "PY=python"
if exist ".venv\Scripts\python.exe" set "PY=.venv\Scripts\python.exe"
if exist "solver\.venv\Scripts\python.exe" set "PY=solver\.venv\Scripts\python.exe"
set "CF=cloudflared.exe"
where cloudflared.exe >nul 2>&1
if errorlevel 1 set "CF=C:\AutoShift_v9\.local\cloudflared.exe"
if exist "solver\cloudflared.exe" set "CF=%CD%\solver\cloudflared.exe"
set "CHECK="
if /I "%~1"=="--check" set "CHECK=--check"
set "AUTOSHIFT_ACCESS_JWT="
echo AutoShift V10 - lichtruc.nsmo.workers.dev
"%PY%" -B -c "from ortools.sat.python import cp_model" >nul 2>&1
if errorlevel 1 (
  echo Khong tim thay Python co OR-Tools. Kiem tra solver\requirements.txt.
  goto failed
)
"%PY%" -B solver\runner.py --url https://lichtruc.nsmo.workers.dev --cloudflared "%CF%" %CHECK%
if not errorlevel 1 exit /b 0
:failed
if not defined CHECK pause
exit /b 1
