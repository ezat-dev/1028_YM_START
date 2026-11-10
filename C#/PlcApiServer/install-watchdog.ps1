# ============================================================================
# install-watchdog.ps1 — PLC API 워치독 설치·시작 (어느 PC에서든 이 파일 하나로)
# ============================================================================
#   1) 이미 돌고 있으면 그대로 둔다 (자동 시작 등록만 확인)
#   2) 5050 포트를 다른 프로그램(run.bat의 dotnet run 등)이 쓰고 있으면 멈추고 안내
#   3) Release 빌드 (서버가 꺼져 있을 때만 — 켜져 있으면 실행 파일이 잠겨 있음)
#   4) 작업 스케줄러 "PLC API Watchdog" 등록 — 이 계정으로 로그온하면 자동 시작 (관리자 권한 불필요)
#   5) 워치독 시작 → 서버(bin\Release\net8.0\PlcApiServer.exe)를 띄우고 30초마다 감시
#   6) /health 응답 확인
# 실행: start-watchdog.bat 더블클릭 (또는 powershell -ExecutionPolicy Bypass -File install-watchdog.ps1)
# 옵션: -NoTask  작업 스케줄러에 등록하지 않고 지금만 실행
# ※ UTF-8(BOM)으로 저장 — Windows PowerShell 5.1이 한글을 깨뜨리지 않게
# ============================================================================
param([switch]$NoTask)
$ErrorActionPreference = "Stop"

$dir      = $PSScriptRoot
$exe      = Join-Path $dir "bin\Release\net8.0\PlcApiServer.exe"
$watchdog = Join-Path $dir "plc-watchdog.ps1"
$taskName = "PLC API Watchdog"

function Step($m) { Write-Host ""; Write-Host "▶ $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "  ✔ $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  ! $m" -ForegroundColor Yellow }
function Fail($m) { Write-Host "  ✖ $m" -ForegroundColor Red; exit 1 }

function Register-WatchdogTask {
    if ($NoTask) { Warn "자동 시작 등록은 건너뜀 (-NoTask)"; return }
    $user = "$env:USERDOMAIN\$env:USERNAME"
    $action    = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$watchdog`"" -WorkingDirectory $dir
    $trigger   = New-ScheduledTaskTrigger -AtLogOn -User $user
    $trigger.Delay = "PT20S"
    $settings  = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
                   -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -StartWhenAvailable
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -Description "로그온 시 PLC API 워치독(plc-watchdog.ps1) 실행 — 서버가 꺼지거나 응답 없으면 자동 재시작" `
        -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
    Ok "작업 스케줄러 '$taskName' 등록 — $user 로그온 20초 뒤 자동 시작 ($watchdog)"
}

Write-Host "PLC API 워치독 설치·시작 — $dir"

# 1) 이미 실행 중?
$running = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'plc-watchdog\.ps1' })
if ($running.Count -gt 0) {
    Step "이미 실행 중"
    Ok "워치독이 이미 돌고 있습니다 (PID $($running.ProcessId -join ', '))"
    Register-WatchdogTask
    exit 0
}

# 2) .NET SDK
Step ".NET 확인"
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) { Fail ".NET 8 SDK가 없습니다 — https://dotnet.microsoft.com 에서 .NET 8 SDK 설치 후 다시 실행하세요" }
Ok ("dotnet " + (dotnet --version))

# 3) 5050 포트를 다른 프로그램이 쓰는지
Step "5050 포트 확인"
$listen = @(Get-NetTCPConnection -LocalPort 5050 -State Listen -ErrorAction SilentlyContinue)
if ($listen.Count -gt 0) {
    $p = Get-Process -Id $listen[0].OwningProcess -ErrorAction SilentlyContinue
    if ($p -and $p.Path -ne $exe) {
        Fail "5050 포트를 다른 프로그램이 쓰고 있습니다: $($p.ProcessName) (PID $($p.Id)). run.bat / dotnet run 창을 닫고 다시 실행하세요"
    }
    Ok "워치독용 서버(Release)가 이미 떠 있음 — 빌드는 건너뜀"
} else {
    Ok "비어 있음"
    # 4) Release 빌드
    Step "Release 빌드 (처음엔 패키지 받느라 1~2분 걸릴 수 있음)"
    Push-Location $dir
    try {
        $out = dotnet build -c Release -nologo -v q 2>&1
        if ($LASTEXITCODE -ne 0) { $out | Select-Object -Last 15 | ForEach-Object { Write-Host "    $_" }; Fail "빌드 실패 — 위 메시지 확인" }
    } finally { Pop-Location }
    if (-not (Test-Path $exe)) { Fail "빌드는 됐는데 실행 파일이 없습니다: $exe" }
    Ok "빌드 완료 — $exe"
}

# 5) 자동 시작 등록
Step "자동 시작 등록"
Register-WatchdogTask

# 6) 지금 시작
Step "워치독 시작"
$started = $false
if (-not $NoTask) {
    try { Start-ScheduledTask -TaskName $taskName; $started = $true } catch { Warn "작업 스케줄러로 시작 실패 — 직접 실행합니다 ($($_.Exception.Message))" }
}
if (-not $started) {
    Start-Process powershell.exe -ArgumentList '-NoProfile','-STA','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',"`"$watchdog`"" -WindowStyle Hidden
}

# 7) 확인
Step "서버 응답 확인 (최대 40초)"
for ($i = 1; $i -le 40; $i++) {
    Start-Sleep -Seconds 1
    try {
        if ((Invoke-WebRequest http://127.0.0.1:5050/health -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200) {
            Ok "서버 정상 (${i}초) — http://localhost:5050/admin/tags.html"
            Ok "트레이(작업 표시줄 오른쪽 아래)에 워치독 아이콘이 생깁니다 — 우클릭: PLC API 열기 / 로그 / 다시 시작 / 종료"
            Ok "로그: $(Join-Path $dir 'watchdog.log')"
            exit 0
        }
    } catch {}
}
Warn "40초 안에 응답이 없습니다 — $(Join-Path $dir 'watchdog.log') 와 appsettings.json(DB 연결)을 확인하세요"
exit 1
