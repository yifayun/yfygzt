@echo off
REM Fallback launcher: force TEMP onto an ASCII path, then run the Setup exe.
setlocal
set "TEMP=%SystemDrive%\yfy-temp"
set "TMP=%SystemDrive%\yfy-temp"
mkdir "%TEMP%" 2>nul

cd /d "%~dp0"
for %%F in (Yifuyun-Workspace-Setup-*.exe) do (
  echo Launching %%F with TEMP=%TEMP%
  start "" "%%F"
  goto :eof
)
echo No Yifuyun-Workspace-Setup-*.exe found in %~dp0
pause
