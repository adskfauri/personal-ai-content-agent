# Oracle A1 AI 서버 (Local AI 전용)

SocialAI의 Local AI Agent를 Oracle Always Free Ampere A1(ARM, 최대 4 OCPU / 24GB)에서 돌리기 위한 스크립트입니다.
Ollama는 `127.0.0.1`에만 열리고, Agent가 Worker로 HTTPS 아웃바운드 요청만 보냅니다. 인바운드 포트는 SSH(22) 외에 열 필요가 없습니다.

## 1. 서버 받기 (용량 부족 자동 재시도)

1. 계정을 **Pay As You Go**로 업그레이드하면 A1 용량을 훨씬 쉽게 받습니다. Always Free 한도 안에서는 요금이 나오지 않습니다.
2. PC에 OCI CLI 설치 후 `oci setup config`.
3. 콘솔에서 VCN/서브넷(공인 서브넷)을 하나 만들고 OCID를 복사합니다. 이미지는 `Canonical Ubuntu 24.04 aarch64` OCID.
4. 실행 (1 OCPU / 6GB로 먼저 받고 → 4 / 24로 자동 확장):

```powershell
./scripts/oracle/Request-OracleA1.ps1 -CompartmentId <tenancy-or-compartment-ocid> -SubnetId <subnet-ocid> `
  -ImageId <ubuntu-24.04-aarch64-image-ocid> -SshPublicKeyFile $HOME/.ssh/id_ed25519.pub
```

AD를 돌아가며 60초 간격으로 계속 시도합니다. 성공하면 공인 IP를 출력합니다. `cloud-init.yaml`이 Ollama 설치와 `qwen2.5:14b` 다운로드까지 해둡니다.

## 2. Agent 설치

PC에서 ARM용으로 빌드해서 올립니다.

```powershell
dotnet publish LocalAiAgent -c Release -r linux-arm64 --self-contained -p:PublishSingleFile=true -o out/agent
tar -czf LocalAiAgent-linux-arm64.tar.gz -C out/agent .
scp LocalAiAgent-linux-arm64.tar.gz scripts/oracle/setup-agent.sh ubuntu@<IP>:~
ssh ubuntu@<IP> "chmod +x setup-agent.sh && sudo ./setup-agent.sh https://<worker-host>/ ./LocalAiAgent-linux-arm64.tar.gz"
```

키는 Worker Secret `LOCAL_AI_AGENT_KEY`와 같은 값을 숨김 입력으로 넣습니다. 서버의 `/etc/socialai/agent.env`(root 600)에만 저장됩니다.

## 3. SocialAI 설정

설정 → Local AI에서 Agent `oracle-a1-agent`를 기본 Agent로 고르고, 모델 `qwen2.5:14b`를 선택한 뒤 AI Provider를 `Local AI Agent`로 저장합니다.

참고: GPU가 없어 14B 모델은 초당 2~5토큰 정도입니다. 하루 몇 개 글 생성에는 충분하지만 즉답용은 아닙니다. 더 빠르게 하려면 `qwen2.5:7b`, 품질 우선이면 14B를 유지하세요.
