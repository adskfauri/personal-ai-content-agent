[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('gemma-4-e2b', 'qwen3-4b')]
    [string]$Model,

    [Parameter(Mandatory)]
    [string]$Image,

    [ValidateRange(1024, 65535)]
    [int]$Port = 18080,

    [ValidateRange(30, 240)]
    [int]$StartupTimeoutSeconds = 240
)

$ErrorActionPreference = 'Stop'
$docker = Get-Command docker -ErrorAction SilentlyContinue
if (-not $docker) { throw 'Docker CLI is unavailable.' }
& $docker.Source info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker engine is not running; local model inference was not tested.' }

$containerName = "socialai-model-qa-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
$runArgs = @('run', '--detach', '--rm', '--name', $containerName, '--cpus', '2', '--memory', '8g',
    '--publish', "127.0.0.1:${Port}:8080", '--env', "MODEL_ALIAS=$Model", '--env', 'LLAMA_CTX_SIZE=4096',
    '--env', 'LLAMA_THREADS=2', '--env', 'LLAMA_MAX_TOKENS=800', $Image)
& $docker.Source @runArgs
if ($LASTEXITCODE -ne 0) { throw 'The local test container could not be started.' }

try {
    $deadline = [DateTimeOffset]::UtcNow.AddSeconds($StartupTimeoutSeconds)
    $ready = $false
    while ([DateTimeOffset]::UtcNow -lt $deadline) {
        try {
            $probe = Invoke-RestMethod -Uri "http://127.0.0.1:${Port}/ready" -TimeoutSec 3
            if ($probe.status -eq 'ready') { $ready = $true; break }
        } catch { }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) { throw "Model did not become ready within $StartupTimeoutSeconds seconds." }

    $prompts = @(
        'Threads에 올릴 한국어 개발 학습 기록을 작성해줘. 주제: AI API를 Cloud Run에 연결할 때 서비스 계정 토큰으로 비공개 인증을 처리했다. 사실만 짧고 자연스럽게 적어줘.',
        'Threads에 올릴 한국어 개발 학습 기록을 작성해줘. 주제: 예약 작업에서 중복 게시를 막기 위해 조건부 상태 전이를 추가했다. 과장 없이 배운 점 중심으로 적어줘.',
        'Threads에 올릴 한국어 개발 학습 기록을 작성해줘. 주제: 무료 사용량을 실시간 비용과 혼동하지 않도록 사용량 추정치와 실제 청구 데이터를 구분했다. 짧고 읽기 쉽게 적어줘.'
    )
    $results = @()
    foreach ($prompt in $prompts) {
        $body = @{ model = $Model; messages = @(@{ role = 'user'; content = $prompt }); max_tokens = 320; temperature = 0.4; stream = $false } | ConvertTo-Json -Depth 5
        $watch = [Diagnostics.Stopwatch]::StartNew()
        $response = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:${Port}/v1/chat/completions" `
            -ContentType 'application/json' -Body $body -TimeoutSec 215
        $watch.Stop()
        $text = [string]$response.choices[0].message.content
        if ([string]::IsNullOrWhiteSpace($text)) { throw 'The model returned an empty completion.' }
        $characters = [System.Globalization.StringInfo]::ParseCombiningCharacters($text).Length
        $results += [pscustomobject]@{
            Model = $Model
            ElapsedMilliseconds = $watch.ElapsedMilliseconds
            PromptTokens = $response.usage.prompt_tokens
            CompletionTokens = $response.usage.completion_tokens
            Characters = $characters
            Under800Characters = ($characters -le 800)
            Text = $text
        }
    }
    $results | Format-List
    if ($results | Where-Object { -not $_.Under800Characters }) { throw 'At least one completion exceeded the 800-character application limit.' }
} finally {
    & $docker.Source rm --force $containerName *> $null
}
