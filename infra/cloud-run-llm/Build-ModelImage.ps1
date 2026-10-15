[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('gemma-4-e2b', 'qwen3-4b')]
    [string]$Model,

    [string]$Tag,
    [string]$Namespace = 'ghcr.io/adskfauri',
    [switch]$PushToGhcr,
    [switch]$ConfirmPublicModelPublication
)

$ErrorActionPreference = 'Stop'

$models = @{
    'gemma-4-e2b' = @{
        Alias = 'gemma-4-e2b'
        Repository = 'google/gemma-4-E2B-it-qat-q4_0-gguf'
        Revision = '675cff42a74c774d6cb76f76d8eacb49b48c9b93'
        File = 'gemma-4-E2B_q4_0-it.gguf'
        Sha256 = 'eae988df5c8a775f9497d61b44081f10595cb321a6f4b205d95a3a5a660b42cd'
        LicenseUrl = 'https://www.apache.org/licenses/LICENSE-2.0.txt'
        ModelCardUrl = 'https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf/resolve/675cff42a74c774d6cb76f76d8eacb49b48c9b93/README.md'
        Image = 'socialai-gemma'
    }
    'qwen3-4b' = @{
        Alias = 'qwen3-4b'
        Repository = 'Qwen/Qwen3-4B-GGUF'
        Revision = 'bc640142c66e1fdd12af0bd68f40445458f3869b'
        File = 'Qwen3-4B-Q4_K_M.gguf'
        Sha256 = '9375c1fd02b321abc3f51b69ff7fcdd187af17f0d694c5b05000b54664292e17'
        LicenseUrl = 'https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/bc640142c66e1fdd12af0bd68f40445458f3869b/LICENSE'
        ModelCardUrl = 'https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/bc640142c66e1fdd12af0bd68f40445458f3869b/README.md'
        Image = 'socialai-qwen'
    }
}

$spec = $models[$Model]
if (-not $Tag) { $Tag = $spec.Revision.Substring(0, 7) }
if ($Tag -notmatch '^[a-zA-Z0-9_.-]{1,80}$') { throw 'Tag may contain only letters, numbers, dot, underscore, and hyphen.' }
if ($PushToGhcr -and -not $ConfirmPublicModelPublication) {
    throw 'A public GHCR push requires both -PushToGhcr and -ConfirmPublicModelPublication. It publishes the model weights to everyone.'
}

$docker = Get-Command docker -ErrorAction SilentlyContinue
if (-not $docker) { throw 'Docker CLI is unavailable. Install/start Docker Desktop, then rerun this local build script.' }
& $docker.Source info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker engine is not running; no image was built or pushed.' }

$modelUrl = "https://huggingface.co/$($spec.Repository)/resolve/$($spec.Revision)/$($spec.File)"
$image = "$Namespace/$($spec.Image):$Tag"
$arguments = @(
    'build', '--pull', '--platform', 'linux/amd64', '--tag', $image,
    '--build-arg', "MODEL_ALIAS=$($spec.Alias)",
    '--build-arg', "MODEL_REVISION=$($spec.Revision)",
    '--build-arg', "MODEL_URL=$modelUrl",
    '--build-arg', "MODEL_SHA256=$($spec.Sha256)",
    '--build-arg', "MODEL_LICENSE_URL=$($spec.LicenseUrl)",
    '--build-arg', "MODEL_CARD_URL=$($spec.ModelCardUrl)",
    '--file', (Join-Path $PSScriptRoot 'Dockerfile'),
    $PSScriptRoot
)

Write-Host "Building one public, model-only image: $image"
Write-Host "Pinned checkpoint: $($spec.Repository)@$($spec.Revision) / $($spec.File)"
& $docker.Source @arguments
if ($LASTEXITCODE -ne 0) { throw "Docker build failed with exit code $LASTEXITCODE." }

if ($PushToGhcr) {
    Write-Warning 'The next operation publishes the model weights and gateway publicly to GitHub Container Registry.'
    & $docker.Source push $image
    if ($LASTEXITCODE -ne 0) { throw "GHCR push failed with exit code $LASTEXITCODE." }
}

Write-Output $image
