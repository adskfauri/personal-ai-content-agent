[CmdletBinding()]
param(
    [string]$SettingsPath = (Join-Path $env:LOCALAPPDATA 'SocialAI\collector-settings.clixml')
)

$ErrorActionPreference = 'Stop'
$runtimeRoot = Split-Path -Parent $SettingsPath
$runner = Join-Path $runtimeRoot 'Run-Collector.ps1'
$agentLog = Join-Path $runtimeRoot 'collector-agent.log'

if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) {
    throw "Collector runner not found: $runner"
}

$createdNew = $false
$mutex = New-Object Threading.Mutex($true, 'Local\SocialAICollectorAgent', [ref]$createdNew)
if (-not $createdNew) {
    $mutex.Dispose()
    exit 0
}

try {
    while ($true) {
        try {
            & $runner -SettingsPath $SettingsPath
        }
        catch {
            "[$(Get-Date -Format o)] $($_.Exception.Message)" | Add-Content -LiteralPath $agentLog
        }

        $settings = Import-Clixml -LiteralPath $SettingsPath
        $intervalMinutes = if ($settings.IntervalMinutes) { [int]$settings.IntervalMinutes } else { 30 }
        Start-Sleep -Seconds ($intervalMinutes * 60)
    }
}
finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
