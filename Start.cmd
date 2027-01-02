@echo off
setlocal
cd /d "%~dp0" || exit /b 1
call Setup.cmd --start %*
exit /b %errorlevel%
