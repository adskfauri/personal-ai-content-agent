[CmdletBinding()]
param()

$adminBytes = [byte[]]::new(48)
$collectorBytes = [byte[]]::new(48)
[Security.Cryptography.RandomNumberGenerator]::Fill($adminBytes)
[Security.Cryptography.RandomNumberGenerator]::Fill($collectorBytes)

[pscustomobject]@{
    ADMIN_KEY = [Convert]::ToBase64String($adminBytes)
    COLLECTOR_KEY = [Convert]::ToBase64String($collectorBytes)
} | Format-List

Write-Host 'Register these with Cloudflare Wrangler. Do not save the output in this repository or a Markdown file.'
