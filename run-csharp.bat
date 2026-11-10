@echo off
chcp 65001 >nul
title PlcApiServer (5050)
REM C# PLC 서버는 워치독으로 띄운다 — Release 빌드 + 로그온 자동 시작 등록 + 꺼지면 자동 재시작.
REM 서버는 창 없이 뒤에서 돌고, 작업 표시줄 오른쪽 아래 트레이에 워치독 아이콘이 생긴다.
REM 콘솔 창에 로그를 보면서 개발할 때는 C#\PlcApiServer\run.bat 을 직접 실행 (이때는 stop-watchdog.bat 먼저).
call "%~dp0C#\PlcApiServer\start-watchdog.bat" /nopause