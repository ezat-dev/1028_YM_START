@echo off
chcp 65001 >nul
echo Stopping MES Backend / Frontend / PlcApiServer...

REM 0) PLC 서버 워치독부터 멈춘다 — 서버만 끄면 워치독이 30초 안에 다시 켠다 (로그온 자동 시작 등록은 그대로)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0C#\PlcApiServer\stop-watchdog.ps1"

REM 1) Kill by window title (covers run-all.bat and direct double-click, both set these titles)
taskkill /F /FI "WINDOWTITLE eq MES Backend*"  /T >nul 2>&1
taskkill /F /FI "WINDOWTITLE eq MES Frontend*" /T >nul 2>&1
taskkill /F /FI "WINDOWTITLE eq PlcApiServer*" /T >nul 2>&1

REM 2) Also kill whatever is actually listening on the ports, in case the window
REM    was closed manually but the underlying java/node/dotnet process kept running.
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":9090" ^| findstr "LISTENING"') do (
  taskkill /F /PID %%p /T >nul 2>&1
)
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":5051" ^| findstr "LISTENING"') do (
  taskkill /F /PID %%p /T >nul 2>&1
)
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":5050" ^| findstr "LISTENING"') do (
  taskkill /F /PID %%p /T >nul 2>&1
)

echo Done.
pause
