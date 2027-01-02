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
set "UV=%KIT%\uv.exe"
set "UV_CACHE_DIR=%CD%\%KIT%\cache"
set "UV_PYTHON_INSTALL_DIR=%CD%\%KIT%\runtimes"
if not exist "%UV%" (
  if not exist "%KIT%\uv.whl" curl.exe -fL --http1.1 --retry 3 --connect-timeout 20 -o "%KIT%\uv.whl.part" "https://files.pythonhosted.org/packages/bf/58/06a44d31faa6c149eb8ff52b5f8788a1a7ab49a99600d648c49c96d0f53d/uv-0.14.0-py3-none-win_amd64.whl" || goto failed
  if not exist "%KIT%\uv.whl" move /y "%KIT%\uv.whl.part" "%KIT%\uv.whl" >nul
  powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $p=Resolve-Path '.local\oneclick\uv.whl'; if([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($p))).Replace('-','') -ne 'bf2aa77b0798ddc74520593c4a89f37deca603761eec08a792587a934f42ecb3'){[IO.File]::Delete($p);throw 'uv checksum failed'}; Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead($p); try{$e=$z.Entries.Where({$_.Name -eq 'uv.exe'})[0]; [IO.Compression.ZipFileExtensions]::ExtractToFile($e,'.local\oneclick\uv.exe',$true)}finally{$z.Dispose()}" || goto failed
)
if not exist "%PY%" "%UV%" venv --no-project --python 3.12 "%KIT%\python" || goto failed
"%UV%" pip install --python "%PY%" -r tools\requirements-win.txt || goto failed

:setup
"%PY%" -u tools\windows_setup.py %*
if errorlevel 1 goto failed
if /i "%~1"=="--setup-only" exit /b 0
if /i "%~1"=="--check" exit /b 0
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
