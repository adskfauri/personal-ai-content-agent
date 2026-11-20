<#
.SYNOPSIS
  Deploys the Cloudflare Worker with a private Node 22 that is used only by this script.
  The machine's global Node (e.g. a company-pinned v14) and PATH are not changed.
#>
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
$root = Split-Path $PSScriptRoot -Parent
$version = 'v22.23.5'
$nodeDir = Join-Path $root '.node'
if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
  $zip = Join-Path $env:TEMP "node-$version.zip"; $tmp = Join-Path $env:TEMP "node-$version"
  Invoke-WebRequest "https://nodejs.org/dist/$version/node-$version-win-x64.zip" -OutFile $zip
  Expand-Archive $zip $tmp -Force
  Move-Item (Join-Path $tmp "node-$version-win-x64") $nodeDir
}
$env:Path = "$nodeDir;$env:Path"   # this process only
Write-Host "node $(node -v)"
Push-Location (Join-Path $root 'cloudflare')
try {
  git -C $root pull --ff-only
  npm ci
  npx wrangler d1 migrations apply DB --remote
  npx wrangler deploy
} finally { Pop-Location }
