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
  "%PY%" -c "import sys, UnityPy, PIL; assert sys.version_info >= (3, 12)" >nul 2>&1
  if not errorlevel 1 goto setup
)
set "PY=%KIT%\python\Scripts\python.exe"
if exist "%PY%" (
  "%PY%" -c "import UnityPy, PIL" >nul 2>&1
  if not errorlevel 1 goto setup
)
echo 正在准备项目专用的 Python 环境，请稍候……
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "tools\bootstrap.ps1"
if errorlevel 1 goto failed

:setup
"%PY%" -u tools\windows_setup.py %*
if errorlevel 1 goto failed
for %%A in (%*) do (
  if /i "%%~A"=="--setup-only" exit /b 0
  if /i "%%~A"=="--check" exit /b 0
)
set "CYTUS2_PYTHON=%CD%\%PY%"
set "PATH=%CD%\%KIT%;%PATH%"
cd /d "%~dp0web" || goto failed
node.exe scripts\start.mjs
if errorlevel 1 goto failed
exit /b 0

:failed
echo 启动未完成。请查看上方信息，处理后重试。
if not defined CYTUS2_NO_PAUSE pause
exit /b 1
