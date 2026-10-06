[CmdletBinding()]
param(
    [string]$SettingsPath = (Join-Path $env:LOCALAPPDATA 'SocialAI\collector-settings.clixml')
)

$ErrorActionPreference = 'Stop'
$logPath = Join-Path (Split-Path -Parent $SettingsPath) 'collector.log'
"[$(Get-Date -Format o)] Runner entered. SettingsExists=$(Test-Path -LiteralPath $SettingsPath -PathType Leaf)" | Add-Content -LiteralPath $logPath

if (-not (Test-Path -LiteralPath $SettingsPath -PathType Leaf)) {
    throw "Collector settings not found: $SettingsPath. Run Install-CollectorAgent.ps1 first."
}

$settings = Import-Clixml -LiteralPath $SettingsPath
$secretPointer = [IntPtr]::Zero
try {
    $secretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($settings.CollectorKey)
    $env:SOCIALAI_API_URL = [string]$settings.ApiUrl
    $env:SOCIALAI_COLLECTOR_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPointer)
    $env:SOCIALAI_COLLECTOR_MODE = 'UPLOAD'
    $env:SOCIALAI_CODEX_PATH = [string]$settings.CodexPath
    $env:SOCIALAI_CHATGPT_EXPORT_PATH = [string]$settings.ChatGptExportPath
    $env:SOCIALAI_STATE_PATH = [string]$settings.StatePath
    $env:SOCIALAI_RECENT_DAYS = [string]$settings.RecentDays

    $dotnetPath = if ($settings.DotnetPath) { [string]$settings.DotnetPath } else { 'dotnet.exe' }
    "[$(Get-Date -Format o)] Collector started." | Add-Content -LiteralPath $logPath
    $output = @(& $dotnetPath ([string]$settings.CollectorDll) 2>&1)
    $exitCode = $LASTEXITCODE
    $output | ForEach-Object { [string]$_ } | Add-Content -LiteralPath $logPath -Encoding UTF8
    $output | Write-Output
    if ($exitCode -ne 0) {
        throw "Collector exited with code $exitCode."
    }
}
catch {
    "[$(Get-Date -Format o)] $($_.Exception.Message)" | Add-Content -LiteralPath $logPath
    throw
}
finally {
    if ($secretPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPointer)
    }
    Remove-Item Env:SOCIALAI_API_URL -ErrorAction SilentlyContinue
    Remove-Item Env:SOCIALAI_COLLECTOR_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:SOCIALAI_COLLECTOR_MODE -ErrorAction SilentlyContinue
    Remove-Item Env:SOCIALAI_CODEX_PATH -ErrorAction SilentlyContinue
    Remove-Item Env:SOCIALAI_CHATGPT_EXPORT_PATH -ErrorAction SilentlyContinue
    Remove-Item Env:SOCIALAI_STATE_PATH -ErrorAction SilentlyContinue
    Remove-Item Env:SOCIALAI_RECENT_DAYS -ErrorAction SilentlyContinue
}
