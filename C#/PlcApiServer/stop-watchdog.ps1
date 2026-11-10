# ============================================================================
# stop-watchdog.ps1 — PLC API 워치독 + 서버 멈춤
#   -Remove : 작업 스케줄러 자동 시작 등록도 지움 (다음 로그온부터 자동으로 안 켜짐)
# 워치독을 먼저 멈춘다 — 서버만 끄면 워치독이 30초 안에 다시 켜기 때문.
# ※ UTF-8(BOM)으로 저장
# ============================================================================
param([switch]$Remove)
$dir = $PSScriptRoot
$exe = Join-Path $dir "bin\Release\net8.0\PlcApiServer.exe"

$wd = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'plc-watchdog\.ps1' })
foreach ($p in $wd) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Write-Host ("워치독 종료: " + $(if ($wd.Count) { "$($wd.Count)개 (PID $($wd.ProcessId -join ', '))" } else { "실행 중 아님" }))

$sv = @(Get-Process PlcApiServer -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })
foreach ($p in $sv) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
Write-Host ("서버 종료: " + $(if ($sv.Count) { "PID $($sv.Id -join ', ')" } else { "실행 중 아님" }))

if ($Remove) {
    if (Get-ScheduledTask -TaskName "PLC API Watchdog" -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName "PLC API Watchdog" -Confirm:$false
        Write-Host "작업 스케줄러 자동 시작 등록 삭제"
    } else { Write-Host "자동 시작 등록 없음" }
} else {
    Write-Host "자동 시작 등록은 그대로 (다음 로그온 때 다시 켜짐 — 지우려면 stop-watchdog.bat /remove)"
}
