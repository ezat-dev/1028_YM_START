# Rebuild (optional) and restart PlcApiServer via the scheduled watchdog task. Test helper.
param([switch]$Build)
$proj = (Resolve-Path (Join-Path $PSScriptRoot "..\PlcApiServer")).Path
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'plc-watchdog\.ps1' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-Process PlcApiServer -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
if ($Build) {
    Push-Location $proj
    dotnet build -c Release -nologo -v q 2>&1 | Select-String -Pattern "error|빌드했습니다" | Select-Object -First 5
    Pop-Location
}
Start-ScheduledTask -TaskName "PLC API Watchdog"
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    try { if ((Invoke-WebRequest http://127.0.0.1:5050/health -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200) { "server up after ${i}s"; break } } catch {}
}
