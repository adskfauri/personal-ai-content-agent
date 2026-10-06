# 배포 및 계정 준비

이 문서는 `adskfauri/personal-ai-content-agent` 비공개 저장소와 Azure Container Apps Consumption을 기준으로 한다. 기본 배포 모드는 반드시 `DRY_RUN`이다.

## 필요한 계정

1. GitHub `adskfauri`: 비공개 저장소, Actions, GHCR 사용
2. Azure 계정과 활성 구독: 종량제 구독도 무방하지만 예산 알림을 먼저 설정
3. Meta Developer/Threads: 기존 앱과 `not_only.burger_dev` 테스트 계정 사용
4. 선택: OpenAI API, Telegram Bot

ChatGPT 계정 대화를 서버가 직접 읽는 공식 범용 API가 있다고 가정하지 않는다. ChatGPT의 `설정 → 데이터 제어 → 데이터 내보내기`로 받은 ZIP/JSON을 로컬 수집기에 지정한다. Codex는 로컬 세션 JSONL을 증분 수집한다.

## 1. GitHub 계정과 저장소

현재 PC에서 다음 명령으로 반드시 `adskfauri` 계정에 로그인한다.

```powershell
gh auth login --hostname github.com --web
gh auth status
gh repo create adskfauri/personal-ai-content-agent --private --source . --remote origin --push
```

다른 계정이 활성화되어 있으면 `gh auth switch --hostname github.com --user adskfauri`를 먼저 실행한다. 이 프로젝트 이외의 저장소는 수정하지 않는다.

## 2. 로컬 검증

```powershell
dotnet restore SocialAI.sln
dotnet build SocialAI.sln --configuration Release --no-restore
dotnet test SocialAI.sln --configuration Release --no-build
docker build -t socialai:local .
```

Docker Desktop의 Linux 엔진이 실행 중이어야 마지막 명령이 동작한다.

## 3. GitHub Environment

저장소의 `Settings → Environments`에서 `production`을 만들고 Required reviewer를 본인으로 설정한다. `scripts/New-DeploymentSecrets.ps1`를 로컬에서 실행한 뒤 출력값을 파일에 저장하지 말고 Environment secret으로 등록한다.

Secrets:

- `APP_ADMIN_KEY`, `COLLECTOR_KEY`
- `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`
- `GHCR_PULL_TOKEN`: `adskfauri`의 packages read-only classic PAT
- 선택: `OPENAI_API_KEY`, `THREADS_ACCESS_TOKEN`, `PUSH_PRIVATE_KEY`, `TELEGRAM_BOT_TOKEN`

Variables:

- 선택: `OPENAI_MODEL`, `PUSH_PUBLIC_KEY`, `PUSH_SUBJECT`, `TELEGRAM_CHAT_ID`

GitHub Actions는 Azure 비밀번호를 저장하지 않고 OIDC를 사용한다. Microsoft 공식 절차대로 Entra 앱 또는 user-assigned identity에 `repo:adskfauri/personal-ai-content-agent:environment:production` subject의 federated credential을 만든다. 배포 identity에는 처음에는 대상 resource group 수준의 Contributor와 User Access Administrator가 필요하다. 첫 배포 후 역할을 더 좁히는 것이 권장된다.

- [Azure Login OIDC 공식 가이드](https://learn.microsoft.com/en-us/azure/developer/github/connect-from-azure-openid-connect)
- [GitHub Azure OIDC 공식 가이드](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-azure)

## 4. 첫 배포

GitHub의 `Actions → deploy-azure → Run workflow`에서 `DRY_RUN`을 선택한다. 워크플로는 다음을 수행한다.

1. 전체 테스트
2. commit SHA 태그로 GHCR 이미지 빌드/푸시
3. OIDC로 Azure 로그인
4. `infra/main.bicep` 배포
5. API/PWA, Azure Table Storage, 17:30 KST 큐레이션 Job, 18~21시 KST 게시 Job 구성

예약 Job의 cron은 UTC 기준이다. 따라서 `08:30 UTC = 17:30 KST`, `09:00~12:00 UTC = 18:00~21:00 KST`로 정의했다.

## 5. PWA와 수집기 연결

배포 출력의 `appUrl`을 모바일에서 열어 홈 화면에 추가한다. 첫 API 동작 시 `APP_ADMIN_KEY`를 한 번 입력한다. 브라우저 로컬 저장소에 보관되므로 공용 기기에서는 사용하지 않는다.

로컬 수집기는 먼저 DRY_RUN으로 확인한다. DRY_RUN은 증분 cursor를 소비하지 않는다.

```powershell
$env:SOCIALAI_API_URL = 'https://YOUR_APP_HOST'
$env:SOCIALAI_COLLECTOR_KEY = 'GITHUB_ENVIRONMENT의_COLLECTOR_KEY'
$env:SOCIALAI_COLLECTOR_MODE = 'DRY_RUN'
dotnet run --project SocialAI.Collector

$env:SOCIALAI_COLLECTOR_MODE = 'LIVE'
dotnet run --project SocialAI.Collector
```

Windows 작업 스케줄러로 로그인 시 또는 30분 간격 실행할 수 있다. PC가 꺼져 있는 동안 수집만 지연되며, 이미 Azure에 들어간 활동의 큐레이션·승인·게시 작업은 계속된다.

## 6. LIVE 전환 조건

다음을 모두 충족한 뒤에만 수동 배포 workflow에서 `LIVE`를 선택한다.

- DRY_RUN 후보 생성 및 모바일 승인/거절 확인
- `PENDING`, `REJECTED` 후보가 게시되지 않는 테스트 확인
- Threads 사용자 token 만료일/권한 확인
- 테스트 계정에 실제 테스트 게시 1건 확인
- 민감정보 마스킹과 차단 동작 확인
- Azure 예산 알림 설정

LIVE는 코드 변경이 아니라 배포 입력값이다. 즉, 실수로 저장소 설정 파일을 바꾸는 것만으로 실게시되지는 않는다.
