@echo off
REM PLC API 워치독 설치·시작 — Release 빌드 + 작업 스케줄러 자동 시작 등록 + 워치독 실행
REM 다른 PC에서도 이 파일만 더블클릭하면 된다. (/nopause : 끝나고 창을 바로 닫음)
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-watchdog.ps1"
set RC=%ERRORLEVEL%
if /I not "%~1"=="/nopause" pause
exit /b %RC%
