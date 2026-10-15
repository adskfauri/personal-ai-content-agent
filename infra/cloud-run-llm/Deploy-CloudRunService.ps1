[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$ProjectId,

    [Parameter(Mandatory)]
    [ValidateSet('gemma-4-e2b', 'qwen3-4b')]
    [string]$Model,

    [Parameter(Mandatory)]
    [string]$Image,

    [Parameter(Mandatory)]
    [string]$InvokerServiceAccount,

    [switch]$AllowBillableDeployment
)

$ErrorActionPreference = 'Stop'
if (-not $AllowBillableDeployment) {
    throw 'No Cloud Run resource was changed. Re-run only after the current billing state and possible charges have been reviewed, with -AllowBillableDeployment.'
}
if ($ProjectId -notmatch '^[a-z][a-z0-9-]{4,28}[a-z0-9]$') { throw 'Invalid Google Cloud project ID.' }
if ($InvokerServiceAccount -notmatch '^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$') { throw 'InvokerServiceAccount must be a service-account email.' }

$models = @{
    'gemma-4-e2b' = @{ Service = 'socialai-gemma'; Cpu = '2'; Memory = '8Gi' }
    'qwen3-4b' = @{ Service = 'socialai-qwen'; Cpu = '2'; Memory = '8Gi' }
}
$spec = $models[$Model]
$expectedImageName = if ($Model -eq 'gemma-4-e2b') { 'socialai-gemma' } else { 'socialai-qwen' }
if ($Image -notmatch "^ghcr\.io/adskfauri/${expectedImageName}:[a-zA-Z0-9_.-]+$") {
    throw "Image must be a version-tagged public GHCR image at ghcr.io/adskfauri/$expectedImageName."
}

$gcloud = Get-Command gcloud -ErrorAction SilentlyContinue
if (-not $gcloud) { throw 'Google Cloud CLI (gcloud) is not installed. No cloud resource was changed.' }
$account = (& $gcloud.Source auth list --filter='status:ACTIVE' --format='value(account)' 2>$null | Select-Object -First 1)
if ($LASTEXITCODE -ne 0 -or -not $account) { throw 'No active gcloud login. Sign in interactively; this script never handles browser credentials.' }
$billingText = (& $gcloud.Source billing projects describe $ProjectId --format='value(billingEnabled)' 2>$null | Select-Object -First 1)
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the project billing state. No deployment was attempted.' }
if ($billingText.Trim().ToLowerInvariant() -ne 'true') { throw 'Billing is not enabled. This script will not enable or reactivate billing.' }

$serviceApi = & $gcloud.Source services list --enabled --project $ProjectId --filter='name:run.googleapis.com' --format='value(name)' 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect enabled APIs. No deployment was attempted.' }
if (-not ($serviceApi -match 'run\.googleapis\.com')) { throw 'Cloud Run API is not enabled. This script does not enable APIs or change billing.' }

$confirmation = "Deploy private $($spec.Service) in asia-northeast2 with 2 vCPU/8GiB, 0-1 instances, 240s timeout, request-based CPU, and bind roles/run.invoker to $InvokerServiceAccount. Billing is enabled; overage and network/logging charges remain possible."
Write-Warning $confirmation
$answer = Read-Host 'Type DEPLOY-PAID-CLOUD-RUN to continue'
if ($answer -cne 'DEPLOY-PAID-CLOUD-RUN') { throw 'Deployment canceled; no Cloud Run resource was changed.' }

$deployArgs = @(
    'run', 'deploy', $spec.Service,
    '--project', $ProjectId,
    '--region', 'asia-northeast2',
    '--execution-environment', 'gen2',
    '--image', $Image,
    '--cpu', $spec.Cpu,
    '--memory', $spec.Memory,
    '--concurrency', '1',
    '--min', '0',
    '--max', '1',
    '--timeout', '240',
    '--port', '8080',
    '--no-allow-unauthenticated',
    '--cpu-throttling',
    '--no-cpu-boost',
    '--startup-probe=httpGet.path=/ready,httpGet.port=8080,periodSeconds=4,timeoutSeconds=3,failureThreshold=60',
    '--set-env-vars', "MODEL_ALIAS=$Model,LLAMA_CTX_SIZE=4096,LLAMA_THREADS=2,LLAMA_MAX_TOKENS=800",
    '--quiet'
)
& $gcloud.Source @deployArgs
if ($LASTEXITCODE -ne 0) { throw "Cloud Run deploy failed with exit code $LASTEXITCODE. Check billing/service usage before retrying." }

& $gcloud.Source run services add-iam-policy-binding $spec.Service --project $ProjectId --region asia-northeast2 `
    --member "serviceAccount:$InvokerServiceAccount" --role roles/run.invoker --quiet
if ($LASTEXITCODE -ne 0) { throw 'Service is deployed but the private invoker binding failed. Do not make the service public; repair the IAM binding before connecting SocialAI.' }

& $gcloud.Source run services describe $spec.Service --project $ProjectId --region asia-northeast2 --format='value(status.url)'
if ($LASTEXITCODE -ne 0) { throw 'Deployment completed but the private service URL could not be read.' }
