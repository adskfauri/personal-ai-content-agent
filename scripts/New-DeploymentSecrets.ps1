[CmdletBinding()]
param(
    [switch]$ConfirmedMissingInCloudflare
)

if (-not $ConfirmedMissingInCloudflare) {
    throw 'First check the Cloudflare secret names. Pass -ConfirmedMissingInCloudflare only when both keys are absent.'
}

$localPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\cloudflare\.dev.vars'))
$content = if (Test-Path -LiteralPath $localPath) {
    [System.IO.File]::ReadAllText($localPath)
} else {
    "# Local Worker values. This file is ignored by Git.`r`n"
}

foreach ($name in @('ADMIN_KEY', 'COLLECTOR_KEY')) {
    $matches = [regex]::Matches($content, "(?m)^$name=(.*)$")
    if ($matches.Count -gt 1) {
        throw "Duplicate $name entries exist in cloudflare/.dev.vars. Resolve them without printing their values."
    }
    if ($matches.Count -eq 1 -and -not [string]::IsNullOrWhiteSpace($matches[0].Groups[1].Value)) {
        throw "A local $name value already exists. No values were changed."
    }
}

$adminBytes = [byte[]]::new(48)
$collectorBytes = [byte[]]::new(48)
[Security.Cryptography.RandomNumberGenerator]::Fill($adminBytes)
[Security.Cryptography.RandomNumberGenerator]::Fill($collectorBytes)

$values = [ordered]@{
    ADMIN_KEY = [Convert]::ToBase64String($adminBytes)
    COLLECTOR_KEY = [Convert]::ToBase64String($collectorBytes)
}

foreach ($name in $values.Keys) {
    $line = "$name=$($values[$name])"
    $pattern = "(?m)^$name=.*$"
    if ([regex]::IsMatch($content, $pattern)) {
        $content = ([regex]::new($pattern)).Replace($content, $line, 1)
    } else {
        if ($content.Length -gt 0 -and -not $content.EndsWith("`n")) { $content += "`r`n" }
        $content += "$line`r`n"
    }
}

[System.IO.File]::WriteAllText($localPath, $content, [System.Text.UTF8Encoding]::new($false))
Write-Host 'Generated ADMIN_KEY and COLLECTOR_KEY in ignored cloudflare/.dev.vars. Store them in Bitwarden and register the required Cloudflare Secrets. Values were not printed.'
