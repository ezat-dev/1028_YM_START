$ErrorActionPreference = "Stop"

# ============================================================================
# PLC API 워치독 — 30초마다 서버(/health)를 확인하고, 꺼졌거나 응답이 없으면 다시 실행한다.
# 로그(watchdog.log)에는 "상태가 바뀔 때"만 한국어로 1줄씩 남긴다:
#   [서버꺼짐] [서버응답없음] [서버재시작] [서버실행] [서버복구 — 멈춘 시각·복구 시각·걸린 시간] ...
# PLC 서버(C#)도 같은 파일에 [통신끊김] [통신복구] [태그이상] [태그정상] 을 남긴다 → 한 파일에서 시간순으로 보인다.
# ※ 이 파일은 UTF-8(BOM 포함)으로 저장해야 한다 — Windows PowerShell 5.1이 한글을 깨뜨리지 않게.
# ============================================================================

# 워치독은 한 개만 — 로그온 때 작업 스케줄러가 띄우고, 누가 또 실행해도 두 번째는 바로 끝낸다
$createdNew = $false
$script:singleInstance = New-Object System.Threading.Mutex($true, "Local\PlcApiWatchdog", [ref]$createdNew)
if (-not $createdNew) { exit }

$exePath = Join-Path $PSScriptRoot "bin\Release\net8.0\PlcApiServer.exe"
$workingDirectory = $PSScriptRoot
$healthUrl = "http://127.0.0.1:5050/health"
$homeUrl = "http://localhost:5050/admin/tags.html"
$logPath = Join-Path $PSScriptRoot "watchdog.log"
$checkIntervalSeconds = 30
$failedChecksBeforeRestart = 2
$unhealthyChecks = 0
$status = "Starting"
$script:notifyIcon = $null
$script:checkTimer = $null
$script:downSince = $null      # 서버가 멈춘(꺼졌거나 응답 없음을 처음 확인한) 시각
$script:downReason = $null     # 그때의 원인

function Write-WatchdogLog {
    param([string]$Kind, [string]$Message)
    $line = "{0} [{1}] {2}{3}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Kind, $Message, [Environment]::NewLine
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    # PLC 서버도 같은 파일에 쓰므로 잠깐 겹치면 몇 번 다시 시도한다
    for ($i = 0; $i -lt 5; $i++) {
        try { [System.IO.File]::AppendAllText($script:logPath, $line, $utf8); return }
        catch { Start-Sleep -Milliseconds 50 }
    }
}

function Format-Duration {
    param([TimeSpan]$Span)
    $parts = @()
    if ($Span.Days -gt 0) { $parts += "$($Span.Days)일" }
    if ($Span.Hours -gt 0) { $parts += "$($Span.Hours)시간" }
    if ($Span.Minutes -gt 0) { $parts += "$($Span.Minutes)분" }
    if ($Span.Seconds -gt 0 -or $parts.Count -eq 0) { $parts += "$($Span.Seconds)초" }
    return ($parts -join " ")
}

# 처음 멈춘 시각과 원인만 기억한다 (이미 멈춰 있으면 그대로 둠)
function Set-Down {
    param([string]$Reason)
    if (-not $script:downSince) {
        $script:downSince = Get-Date
        $script:downReason = $Reason
    }
}

function Set-WatchdogStatus {
    param(
        [string]$NewStatus,
        [string]$Tooltip,
        [System.Drawing.Icon]$Icon
    )
    $changed = $script:status -ne $NewStatus
    $script:status = $NewStatus
    if ($script:notifyIcon) {
        $script:notifyIcon.Text = $Tooltip
        $script:notifyIcon.Icon = $Icon
    }
    return $changed
}

function Get-ServerProcesses {
    $processes = Get-CimInstance Win32_Process -Filter "name='PlcApiServer.exe'" -ErrorAction Stop
    return @($processes | Where-Object { $_.ExecutablePath -ieq $exePath })
}

function Test-ServerHealth {
    try {
        $response = Invoke-WebRequest -Uri $healthUrl -TimeoutSec 5 -UseBasicParsing
        return [int]$response.StatusCode -eq 200
    }
    catch {
        return $false
    }
}

function Start-Server {
    if (-not (Test-Path -LiteralPath $exePath)) {
        Write-WatchdogLog "워치독오류" "실행 파일이 없음: $exePath (빌드 필요)"
        return
    }

    $process = Start-Process -FilePath $exePath -WorkingDirectory $workingDirectory -WindowStyle Hidden -PassThru
    Write-WatchdogLog "서버실행" "PLC API 실행 (PID=$($process.Id))"
}

function Restart-Server {
    $processes = @(Get-ServerProcesses)
    foreach ($process in $processes) {
        Write-WatchdogLog "서버중지" "PLC API 강제 종료 (PID=$($process.ProcessId))"
        Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
    }

    Start-Sleep -Seconds 2
    Start-Server
    $script:unhealthyChecks = 0
}

function Invoke-WatchdogCheck {
    try {
        $processes = @(Get-ServerProcesses)
        if (Test-ServerHealth) {
            $script:unhealthyChecks = 0
            $changed = Set-WatchdogStatus "Healthy" "PLC API 정상 | 워치독 감시 중" ([System.Drawing.SystemIcons]::Information)
            if ($script:downSince) {
                $now = Get-Date
                Write-WatchdogLog "서버복구" ("PLC API 다시 정상 — 멈춘 시각 {0:MM-dd HH:mm:ss} → 복구 {1:MM-dd HH:mm:ss}, 걸린 시간 {2} (원인: {3})" -f `
                    $script:downSince, $now, (Format-Duration ($now - $script:downSince)), $script:downReason)
                $script:downSince = $null
                $script:downReason = $null
            }
            elseif ($changed) {
                Write-WatchdogLog "서버정상" "PLC API 정상 응답"
            }
        }
        elseif ($processes.Count -eq 0) {
            Set-WatchdogStatus "Starting" "PLC API 시작 중 | 워치독 감시 중" ([System.Drawing.SystemIcons]::Warning) | Out-Null
            Set-Down "서버 프로그램이 꺼져 있었음"
            Write-WatchdogLog "서버꺼짐" "PLC API 프로그램이 실행 중이 아님 → 자동으로 다시 실행"
            Start-Server
        }
        else {
            $script:unhealthyChecks++
            Set-Down "서버가 응답하지 않음 (프로그램은 실행 중)"
            if ($script:unhealthyChecks -ge $failedChecksBeforeRestart) {
                Set-WatchdogStatus "Restarting" "PLC API 재시작 중 | 워치독 감시 중" ([System.Drawing.SystemIcons]::Error) | Out-Null
                Write-WatchdogLog "서버재시작" ("PLC API가 {0}회 연속(약 {1}초) 응답하지 않음 → 강제로 다시 시작" -f $script:unhealthyChecks, ($script:unhealthyChecks * $checkIntervalSeconds))
                Restart-Server
            }
            else {
                if (Set-WatchdogStatus "Unhealthy" "PLC API 응답 없음 | 재확인 중" ([System.Drawing.SystemIcons]::Warning)) {
                    Write-WatchdogLog "서버응답없음" ("PLC API가 응답하지 않음 ({0}/{1}) → {2}초 뒤 다시 확인" -f $script:unhealthyChecks, $failedChecksBeforeRestart, $checkIntervalSeconds)
                }
            }
        }
    }
    catch {
        Set-WatchdogStatus "WatchdogError" "워치독 오류 | 로그 확인 필요" ([System.Drawing.SystemIcons]::Error) | Out-Null
        Write-WatchdogLog "워치독오류" "서버 확인 중 오류: $($_.Exception.Message)"
    }
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Icon = [System.Drawing.SystemIcons]::Information
$notifyIcon.Text = "PLC API 상태 확인 중 | 워치독 실행 중"
$notifyIcon.Visible = $true
$script:notifyIcon = $notifyIcon

$contextMenu = New-Object System.Windows.Forms.ContextMenuStrip
$openDashboard = $contextMenu.Items.Add("PLC API 열기")
$openDashboard.add_Click({ Start-Process $script:homeUrl })
$openLog = $contextMenu.Items.Add("워치독 로그 열기")
$openLog.add_Click({ Start-Process -FilePath "notepad.exe" -ArgumentList "`"$script:logPath`"" })
$restartServer = $contextMenu.Items.Add("PLC 서버 다시 시작")
$restartServer.add_Click({
    try {
        Set-WatchdogStatus "Restarting" "PLC API 재시작 중 | 워치독 감시 중" ([System.Drawing.SystemIcons]::Warning) | Out-Null
        Write-WatchdogLog "수동재시작" "트레이 메뉴에서 PLC 서버 다시 시작"
        Set-Down "트레이 메뉴에서 수동 재시작"
        Restart-Server
    }
    catch {
        Set-WatchdogStatus "WatchdogError" "워치독 오류 | 로그 확인 필요" ([System.Drawing.SystemIcons]::Error) | Out-Null
        Write-WatchdogLog "워치독오류" "수동 재시작 실패: $($_.Exception.Message)"
    }
})
$contextMenu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null
$exitWatchdog = $contextMenu.Items.Add("워치독 종료")
$exitWatchdog.add_Click({
    Write-WatchdogLog "워치독종료" "트레이 메뉴에서 워치독 종료 (이후 서버가 꺼져도 자동으로 다시 켜지지 않음)"
    $script:checkTimer.Stop()
    $script:notifyIcon.Visible = $false
    $script:notifyIcon.Dispose()
    $contextMenu.Dispose()
    [System.Windows.Forms.Application]::ExitThread()
})
$notifyIcon.ContextMenuStrip = $contextMenu
$notifyIcon.add_DoubleClick({ Start-Process $script:homeUrl })

$checkTimer = New-Object System.Windows.Forms.Timer
$checkTimer.Interval = $checkIntervalSeconds * 1000
$checkTimer.add_Tick({ Invoke-WatchdogCheck })
$script:checkTimer = $checkTimer

Write-WatchdogLog "워치독시작" "워치독 시작 — ${checkIntervalSeconds}초마다 PLC API 확인"
Invoke-WatchdogCheck
$checkTimer.Start()
[System.Windows.Forms.Application]::Run()
