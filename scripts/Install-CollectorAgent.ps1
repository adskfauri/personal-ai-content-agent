[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^https://')]
    [string]$ApiUrl,

    [string]$ChatGptExportPath = '',

    [Security.SecureString]$CollectorKey,

    [ValidateRange(5, 1440)]
    [int]$IntervalMinutes = 30,

    [ValidateRange(1, 30)]
    [int]$RecentDays = 2
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$collectorProject = Join-Path $projectRoot 'SocialAI.Collector\SocialAI.Collector.csproj'
$runner = Join-Path $PSScriptRoot 'Run-Collector.ps1'
$agent = Join-Path $PSScriptRoot 'Run-CollectorAgent.ps1'
$runtimeRoot = Join-Path $env:LOCALAPPDATA 'SocialAI'
$publishRoot = Join-Path $runtimeRoot 'collector'
$runtimeRunner = Join-Path $runtimeRoot 'Run-Collector.ps1'
$runtimeAgent = Join-Path $runtimeRoot 'Run-CollectorAgent.ps1'
$settingsPath = Join-Path $runtimeRoot 'collector-settings.clixml'
$statePath = Join-Path $runtimeRoot 'collector-state.json'
$collectorDll = Join-Path $publishRoot 'SocialAI.Collector.dll'
$codexPath = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.codex\sessions'
$dotnetPath = (Get-Command dotnet.exe -ErrorAction Stop).Source
$powershellPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

if (-not (Test-Path -LiteralPath $collectorProject -PathType Leaf)) {
    throw "Collector project not found: $collectorProject"
}
if (-not (Test-Path -LiteralPath $codexPath -PathType Container)) {
    throw "Codex sessions folder not found: $codexPath"
}
if ($ChatGptExportPath -and -not (Test-Path -LiteralPath $ChatGptExportPath)) {
    throw "ChatGPT export path not found: $ChatGptExportPath"
}

$collectorKey = if ($CollectorKey) { $CollectorKey } else { Read-Host 'Cloudflare COLLECTOR_KEY' -AsSecureString }
if ($collectorKey.Length -eq 0) {
    throw 'COLLECTOR_KEY is required.'
}

New-Item -ItemType Directory -Path $runtimeRoot -Force | Out-Null
Copy-Item -LiteralPath $runner -Destination $runtimeRunner -Force
Copy-Item -LiteralPath $agent -Destination $runtimeAgent -Force
dotnet publish $collectorProject --configuration Release --output $publishRoot
if ($LASTEXITCODE -ne 0) {
    throw "dotnet publish failed with code $LASTEXITCODE."
}

[pscustomobject]@{
    ApiUrl = $ApiUrl.TrimEnd('/')
    CollectorKey = $collectorKey
    CodexPath = $codexPath
    ChatGptExportPath = $ChatGptExportPath
    StatePath = $statePath
    RecentDays = $RecentDays
    IntervalMinutes = $IntervalMinutes
    CollectorDll = $collectorDll
    DotnetPath = $dotnetPath
} | Export-Clixml -LiteralPath $settingsPath -Force

$startupFolder = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupFolder 'SocialAI Local Collector.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $powershellPath
$shortcut.Arguments = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$runtimeAgent`" -SettingsPath `"$settingsPath`""
$shortcut.WorkingDirectory = $runtimeRoot
$shortcut.WindowStyle = 7
$shortcut.Description = 'SocialAI local Codex and ChatGPT export collector'
$shortcut.Save()

if (Get-ScheduledTask -TaskName 'SocialAI Local Collector' -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName 'SocialAI Local Collector' -Confirm:$false
}

$arguments = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$runtimeAgent`" -SettingsPath `"$settingsPath`""
$runningAgents = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
    Where-Object { $_.CommandLine -like "*$runtimeAgent*" }
foreach ($process in $runningAgents) {
    Stop-Process -Id $process.ProcessId -Force
}
if ($runningAgents) {
    Start-Sleep -Seconds 1
}
Start-Process -FilePath $powershellPath -ArgumentList $arguments -WindowStyle Hidden

Write-Host "Collector agent installed for Windows user $env:USERNAME."
Write-Host "Schedule: every $IntervalMinutes minute(s), starting automatically at sign-in."
Write-Host "Settings: $settingsPath"
Write-Host "Startup shortcut: $shortcutPath"
Write-Host 'Threads publishing remains DRY_RUN/LIVE independently on Cloudflare.'
