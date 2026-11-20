<#
.SYNOPSIS
  Keeps requesting an Oracle Cloud Always Free Ampere A1 instance until capacity is available.

.DESCRIPTION
  Cycles through every availability domain in the region and retries "Out of host capacity"
  errors. By default it asks for a small shape (1 OCPU / 6 GB) which is far easier to get,
  then resizes the instance to the target shape (4 OCPU / 24 GB) once it exists.

  Requires the OCI CLI (`oci setup config` already done). No secrets are written by this script.

.EXAMPLE
  ./Request-OracleA1.ps1 -CompartmentId ocid1.tenancy.oc1..xxx -SubnetId ocid1.subnet.oc1..xxx `
    -ImageId ocid1.image.oc1..xxx -SshPublicKeyFile ~/.ssh/id_ed25519.pub
#>
param(
  [Parameter(Mandatory)] [string] $CompartmentId,
  [Parameter(Mandatory)] [string] $SubnetId,
  [Parameter(Mandatory)] [string] $ImageId,          # Canonical Ubuntu 24.04 aarch64 image OCID for your region
  [Parameter(Mandatory)] [string] $SshPublicKeyFile,
  [string] $DisplayName = 'socialai-ai-server',
  [double] $StartOcpus = 1,
  [double] $StartMemoryGb = 6,
  [double] $TargetOcpus = 4,
  [double] $TargetMemoryGb = 24,
  [int] $BootVolumeGb = 100,
  [int] $RetrySeconds = 60,
  [string] $CloudInitFile = (Join-Path $PSScriptRoot 'cloud-init.yaml')
)

$ErrorActionPreference = 'Stop'
if (-not (Get-Command oci -ErrorAction SilentlyContinue)) { throw 'OCI CLI(oci)가 없습니다. https://docs.oracle.com/iaas/Content/API/SDKDocs/cliinstall.htm' }

$existing = oci compute instance list --compartment-id $CompartmentId --display-name $DisplayName --lifecycle-state RUNNING --query 'data[0].id' --raw-output 2>$null
if ($existing) { Write-Host "이미 실행 중인 인스턴스가 있습니다: $existing"; return }

$ads = (oci iam availability-domain list --compartment-id $CompartmentId --query 'data[].name' | ConvertFrom-Json)
if (-not $ads) { throw 'Availability Domain 목록을 가져오지 못했습니다.' }
$shapeConfig = @{ ocpus = $StartOcpus; memoryInGBs = $StartMemoryGb } | ConvertTo-Json -Compress
$shapeConfigFile = New-TemporaryFile; Set-Content -Path $shapeConfigFile -Value $shapeConfig -Encoding ascii

$attempt = 0
while ($true) {
  foreach ($ad in $ads) {
    $attempt++
    Write-Host ("[{0:HH:mm:ss}] #{1} {2} 에 A1 {3} OCPU / {4} GB 요청" -f (Get-Date), $attempt, $ad, $StartOcpus, $StartMemoryGb)
    $output = oci compute instance launch `
      --compartment-id $CompartmentId --availability-domain $ad --display-name $DisplayName `
      --shape VM.Standard.A1.Flex --shape-config "file://$shapeConfigFile" `
      --image-id $ImageId --subnet-id $SubnetId --assign-public-ip true `
      --boot-volume-size-in-gbs $BootVolumeGb `
      --ssh-authorized-keys-file $SshPublicKeyFile `
      --user-data-file $CloudInitFile `
      --wait-for-state RUNNING --max-wait-seconds 900 2>&1 | Out-String
    if ($LASTEXITCODE -eq 0) {
      $instance = ($output | ConvertFrom-Json).data
      Write-Host "생성 성공: $($instance.id)" -ForegroundColor Green
      if ($TargetOcpus -gt $StartOcpus -or $TargetMemoryGb -gt $StartMemoryGb) {
        Write-Host "목표 크기($TargetOcpus OCPU / $TargetMemoryGb GB)로 변경 시도 (재부팅됨)"
        $target = @{ ocpus = $TargetOcpus; memoryInGBs = $TargetMemoryGb } | ConvertTo-Json -Compress
        Set-Content -Path $shapeConfigFile -Value $target -Encoding ascii
        $resized = $false
        while (-not $resized) {
          oci compute instance update --instance-id $instance.id --shape-config "file://$shapeConfigFile" --force --wait-for-state RUNNING --max-wait-seconds 900 *> $null
          if ($LASTEXITCODE -eq 0) { $resized = $true; Write-Host '크기 변경 완료' -ForegroundColor Green }
          else { Write-Host "크기 변경 용량 부족 · $RetrySeconds 초 후 재시도 (작은 크기로는 이미 사용 가능)"; Start-Sleep -Seconds $RetrySeconds }
        }
      }
      $ip = oci compute instance list-vnics --instance-id $instance.id --query 'data[0]."public-ip"' --raw-output
      Write-Host "공인 IP: $ip  →  ssh ubuntu@$ip" -ForegroundColor Green
      Remove-Item $shapeConfigFile -ErrorAction SilentlyContinue
      return
    }
    if ($output -match 'Out of host capacity|OutOfCapacity|InternalError|TooManyRequests') {
      Write-Host '  용량 부족/일시 오류 · 다음 AD로'
      Start-Sleep -Seconds 5
      continue
    }
    if ($output -match 'LimitExceeded') { throw "무료 한도 초과: 기존 A1 인스턴스나 부트 볼륨을 확인하세요.`n$output" }
    throw "예상하지 못한 오류로 중단합니다.`n$output"
  }
  Start-Sleep -Seconds $RetrySeconds
}
