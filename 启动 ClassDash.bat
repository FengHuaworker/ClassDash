@echo off
chcp 65001 >nul
setlocal
rem 某些环境会设置 ELECTRON_RUN_AS_NODE，会让 Electron 退化成纯 Node，必须清掉
set "ELECTRON_RUN_AS_NODE="
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo [ClassDash] 未找到 Electron 运行时，请先执行：npm install
  pause
  exit /b 1
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0"
exit /b 0
