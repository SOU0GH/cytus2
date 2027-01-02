@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
set "PYTHONNOUSERSITE=1"
set "PYTHONPATH="
set "KIT=.local\oneclick"
if not exist "%KIT%" mkdir "%KIT%"
set "PY=.venv\Scripts\python.exe"
if exist "%PY%" (
  "%PY%" -c "import sys, UnityPy, PIL; sys.exit(sys.version_info < (3, 12) or sys.maxsize <= 2**32)" >nul 2>&1
  if not errorlevel 1 goto setup
)
set "PY=%KIT%\python\Scripts\python.exe"
if exist "%PY%" (
  "%PY%" -c "import sys, UnityPy, PIL; sys.exit(sys.version_info < (3, 12) or sys.maxsize <= 2**32)" >nul 2>&1
  if not errorlevel 1 goto setup
)
if /i "%CYTUS2_PROXY_MODE%"=="auto" goto bootstrap
if /i "%CYTUS2_PROXY_MODE%"=="direct" goto bootstrap
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "tools\bootstrap.ps1" -Prompt Proxy
if "%errorlevel%"=="10" goto proxy_auto
if not "%errorlevel%"=="11" goto failed
set "CYTUS2_PROXY_MODE=direct"
goto bootstrap

:proxy_auto
set "CYTUS2_PROXY_MODE=auto"

:bootstrap
set "PROBE=%KIT%\python-%RANDOM%-%RANDOM%.txt"
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "tools\bootstrap.ps1" -ResultFile "%PROBE%"
if "%errorlevel%"=="2" goto manual
if errorlevel 1 goto failed
if exist "%PROBE%" (
  set /p "PY="<"%PROBE%"
  del "%PROBE%"
) else (
  set "CYTUS2_ENV_MODE=auto"
)

:setup
"%PY%" -u tools\windows_setup.py %*
if "%errorlevel%"=="2" goto manual
if errorlevel 1 goto failed
for %%A in (%*) do (
  if /i "%%~A"=="--setup-only" exit /b 0
  if /i "%%~A"=="--check" exit /b 0
)
for %%P in ("%PY%") do set "CYTUS2_PYTHON=%%~fP"
set "PATH=%CD%\%KIT%;%PATH%"
cd /d "%~dp0web" || goto failed
node.exe scripts\start.mjs
if errorlevel 1 goto failed
exit /b 0

:manual
if not defined CYTUS2_NO_PAUSE pause
exit /b 2

:failed
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "tools\bootstrap.ps1" -Prompt Failed
if not defined CYTUS2_NO_PAUSE pause
exit /b 1
