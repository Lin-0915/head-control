@echo off
setlocal
if not exist "%~dp0node_modules\electron\dist\electron.exe" (
  echo Electron is unavailable. Run pnpm install and pnpm exec electron --version first.
  pause
  exit /b 1
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
