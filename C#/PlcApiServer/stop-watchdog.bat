@echo off
REM PLC API 워치독 + 서버 멈춤.  /remove : 로그온 자동 시작 등록도 삭제   /nopause : 창 바로 닫기
chcp 65001 >nul
set REMOVE=
if /I "%~1"=="/remove" set REMOVE=-Remove
if /I "%~2"=="/remove" set REMOVE=-Remove
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-watchdog.ps1" %REMOVE%
if /I not "%~1"=="/nopause" if /I not "%~2"=="/nopause" pause
