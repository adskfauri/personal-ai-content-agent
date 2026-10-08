# SocialAI

공유할 가치가 있다고 고른 ChatGPT/Codex 내용을 Markdown으로 등록하고, 필요한 원재료만 AI로 Threads 글로 가공해 승인·예약·게시하는 개인용 콘텐츠 앱입니다. 운영 경로는 Cloudflare Workers + D1 + Workers AI + PWA이며 다중 사용자 SaaS, 결제, 유료 VM은 사용하지 않습니다.

일상 운영은 ChatGPT와 Codex의 자연어 요청으로 할 수 있습니다. 두 어댑터는 `POST /api/commands` 하나를 호출해 같은 Inbox·Safety·Smart Queue·Threads 흐름을 사용합니다. 대시보드와 Markdown Inbox도 고급 확인·수정 경로로 유지합니다. 자동화가 켜져 있으면 새 Inbox 원재료는 다음 자동 처리 주기에 AI로 가공될 수 있습니다.

기본 설정은 Threads 게시 `DRY_RUN`이므로 실행만으로 외부 게시가 발생하지 않습니다. Cloud에서는 `APPROVED`이고 예약 시각이 지난 후보만 게시 경로에 들어가며, `PENDING`과 `REJECTED`는 절대 게시하지 않습니다. 로컬 수집기의 `UPLOAD`는 게시가 아니라 마스킹된 활동을 D1으로 전송하는 모드입니다.

## 현재 권장 운영 경로

```mermaid
flowchart LR
    CG[ChatGPT / Codex 자연어] --> CMD[/POST /api/commands/]
    CG --> MD[공통 Markdown]
    MD --> PWA[모바일 PWA 업로드]
    CMD --> CORE[공통 Content Agent]
    PWA --> CORE
    CORE --> INBOX[(D1 Inbox / 원재료)]
    CORE --> SAFETY[마스킹·Safety·중복 검사]
    SAFETY -->|허용된 생성 Intent| AI[Workers AI]
    AI --> CAND[게시 후보 / Queue]
    CAND -->|OK / Edit / NO| PWA
    PWA --> D1[(D1 예약/이력)]
    D1 --> PUB[매분 예약 복구 Cron]
    PUB -->|APPROVED only| TH[Threads 공식 API]
    PUB --> PUSH[Web Push<br/>Telegram fallback]
```

서버 구성과 계정 연결은 [배포 가이드](docs/DEPLOYMENT.md), 비용 경계는 [비용 가이드](docs/COST.md)를 따릅니다.

## ChatGPT + Codex 공통 자연어 명령

- 자연어와 Intent, 기본 시간·안전 동작: [docs/COMMANDS.md](docs/COMMANDS.md)
- ChatGPT GPT Action 가져오기: [docs/commands.openapi.yaml](docs/commands.openapi.yaml)
- ChatGPT GPT Instructions: [docs/CHATGPT_ACTION_INSTRUCTIONS.md](docs/CHATGPT_ACTION_INSTRUCTIONS.md)
- Codex 저장소 어댑터: [AGENTS.md](AGENTS.md)와 `scripts/command-api.mjs`

외부에서 호출할 때는 Worker에 `PERSONAL_API_KEY`를 Secret으로 등록하고 ChatGPT Action 인증에 사용합니다. Codex CLI는 환경변수 또는 무시되는 `cloudflare/.dev.vars`에서 이 키를 읽습니다. 실제 키 값은 Git·문서·대화에 기록하지 않습니다. ChatGPT Action의 실제 Worker URL과 인증 설정은 계정에서 한 번 연결해야 합니다.

## 아키텍처

```mermaid
flowchart TD
    CHAT[ChatGPT/Codex export 파일] --> COLLECT[Activity Collector]
    GH[GitHub 공식 API] --> COLLECT
    COLLECT --> ACT[(ACTIVITY)]
    ACT --> FILTER[기술 주제 분류·개인/업무 개인정보 필터]
    FILTER --> CURATE[하루 분석·중복 제거·점수화·최대 4개 큐]
    CURATE --> CONTENT[(CONTENT queue)]
    CONTENT --> SCHED[17:30 큐 생성<br/>18/19/20/21 게시 슬롯<br/>Asia/Seoul]
    SCHED --> TH[Threads Publisher]
    SCHED --> XP[X Publisher]
    TH --> META[Meta Threads 공식 API]
    XP --> XAPI[X 공식 API]
    META --> LOG[(PUBLISH_LOG)]
    XAPI --> LOG
```

주요 실행 흐름은 `대화/개발 활동 수집 → 기술 활동 선별 → 하루 단위 분석 → 개인정보·중복 검증 → 최대 4개 예약 큐 → 슬롯별 게시`입니다. 게시 플랫폼은 독립 실행되므로 Threads 성공/X 실패 같은 부분 성공을 `PARTIAL_FAILED`로 기록합니다.

## 프로젝트 구조

```text
SocialAI.sln
├─ cloudflare             무료 운영 배포 단위
│  ├─ public             모바일 PWA 정적 파일
│  ├─ src                API, 큐레이션, 게시, 알림
│  ├─ migrations         D1 스키마
│  └─ wrangler.jsonc     Workers AI, D1, Cron 연결
├─ SocialAI.Cloud         로컬/대체 .NET Cloud API 구현
├─ SocialAI.Cloud.Tests   상태 전이와 개인정보 fail-closed 테스트
├─ SocialAI.Collector     Codex/ChatGPT 로컬 증분 동기화
├─ SocialAI.Worker
│  ├─ Activities       GitHub 및 ChatGPT/Codex 파일 수집기와 저장 서비스
│  ├─ AI               전처리, Cloud LLM, LocalHybrid BETA placeholder
│  ├─ Data             Entity, DbContext, EF Core Migration
│  ├─ Jobs             수집·생성·게시 작업
│  ├─ Options          설정 모델과 검증
│  ├─ Publishing       Threads/X 공식 API 클라이언트
│  ├─ Services         분류, 큐레이션, 개인정보 검사, DryRun, Retry, 스케줄 판정, 수동 게시
│  └─ Workers          BackgroundService 스케줄러
└─ SocialAI.Worker.Tests
   └─ 중복, 전처리, 길이, Secret, 시간대, Retry, API 실패 테스트
```

운영 기본 경로는 `cloudflare/`만 배포하면 되는 단일 Worker입니다. 같은 Worker가 API와 PWA를 제공하고 D1에 상태를 저장합니다. 자동 운영은 새 Inbox를 우선 처리하고, 없을 때 의미 있는 GitHub 활동과 미사용 자료를 확인해 안전·중복·품질 검사를 통과한 후보만 예약합니다. 검색 fallback은 선택 Secret `BRAVE_SEARCH_API_KEY`가 설정된 경우 신뢰 출처 allowlist를 사용합니다. 예약 게시에는 기존처럼 `PUBLISH_MODE=LIVE`가 필요하며 기본값은 DRY_RUN입니다. 기존 `SocialAI.Cloud` .NET 구현은 대체 구현으로 유지하지만 운영 배포 대상은 아닙니다.

Cloudflare는 로컬 C드라이브에 접근하지 않습니다. 선택 기능인 `SocialAI.Collector`만 `%USERPROFILE%\.codex\sessions`를 증분 읽고 로컬에서 민감정보를 마스킹한 뒤 전송합니다. 설치 스크립트의 기본값은 자동 실행 OFF이며 `-EnableAutoStart`를 명시했을 때만 로그인 시 실행됩니다. 수집 결과도 곧바로 AI 처리되지 않습니다.

## Cloud/PWA 빠른 로컬 실행

```powershell
dotnet run --project .\SocialAI.Cloud
```

브라우저에서 출력된 localhost 주소를 열면 후보함 PWA를 볼 수 있습니다. .NET 로컬 기본 저장소는 메모리이며 API key 검사는 꺼져 있습니다. 운영 Cloudflare Worker는 D1과 API key 검사를 사용합니다.

```powershell
# 샘플 활동 동기화 전 점검: cursor를 소비하지 않음
$env:SOCIALAI_COLLECTOR_MODE = 'DRY_RUN'
dotnet run --project .\SocialAI.Collector
```

Cloudflare Worker 검증:

```powershell
cd .\cloudflare
npm ci
npm run check
npm test
npx wrangler deploy --dry-run
```

## 구현 범위와 보류 범위

구현됨:

- .NET 10 Worker, DI, Options, `HttpClientFactory`, Structured Logging
- EF Core 10 + SQL Server, `ACTIVITY`/`CONTENT`/`PUBLISH_LOG`, 초기 Migration
- `SOURCE + SOURCE_ID` 유니크 인덱스와 콘텐츠 SHA-256 중복 방지
- GitHub Events API 기반 Commit/PR/Issue/Create/Delete/Release 활동 수집
- Merge/build/generated noise 제거와 알려진 Secret 패턴 마스킹
- OpenAI-compatible Chat Completions JSON 응답을 사용하는 Cloud LLM adapter
- Threads 텍스트 컨테이너 생성 후 게시하는 2단계 API 흐름
- X `POST /2/tweets` 게시 흐름
- 408/429/5xx/timeout/network 오류 최대 3회 exponential backoff
- ChatGPT/Codex JSON·JSONL·Markdown·텍스트 export 파일 import adapter
- 기술 주제만 선별하고 게임·음식·건강·가족·금융·일정 등 개인 주제 제외
- 회사명/서비스명/직원·고객/내부 URL·DB 식별자·토큰·비밀번호 등 업무 정보 위험 점수화 및 일반화
- 하루 17:30 전체 분석, 관련 활동 그룹화, 중복 제거, 기술/공유/신선도/마케팅 점수화, 최대 4개 예약
- Threads 18:00/19:00/20:00/21:00 슬롯과 빈 슬롯 유지, DryRun 파일 출력
- `CONTENT`에 `SCHEDULED_AT`, `SEQUENCE`, 원본 활동·점수·프라이버시 메타데이터 저장
- 직접 문자열로 플랫폼 연결부터 검증하는 수동 게시 명령

TODO/BETA:

- OAuth 동의 화면과 access/refresh token 발급 자동화. 현재는 공식 콘솔에서 발급한 사용자 토큰을 Secret Store에 넣습니다.
- Local LLM `LocalHybrid` 실제 구현. 인터페이스와 실패 메시지만 있습니다.
- 실시간 ChatGPT/Codex 계정 접근이나 비공식 크롤링은 구현하지 않았습니다. 공식 export 파일을 import 경로로 사용합니다.
- X의 URL 가중치 등 공식 weighted character counting. 현재는 Unicode text element 기준 보수적 최대 길이 검사입니다.
- Threads 장기 토큰 자동 갱신과 세부 운영 모니터링.

## 사전 준비

- .NET SDK 10.0.302 이상
- SQL Server 또는 Windows LocalDB
- 선택 기능에 따라 GitHub token, Cloud LLM key, Threads/X 사용자 access token

```powershell
cd 'C:\Users\USER\Desktop\건s폴더\00. gunu_자료\SocialAI'
dotnet tool restore
dotnet restore
dotnet build SocialAI.sln
dotnet test SocialAI.sln
```

## DB 설정

개발 기본값은 LocalDB의 `SocialAI` 데이터베이스입니다. 다른 SQL Server를 쓸 때는 저장소 파일에 실제 암호를 넣지 말고 환경변수나 User Secrets를 사용합니다.

로컬 DB에서 별도 MSSQL 또는 클라우드 DB로 옮길 때는 [데이터베이스 연결 및 이관 가이드](docs/DATABASE_MIGRATION.md)를 기준으로 작업합니다.

일일 분석·개인정보 필터·예약 큐의 상세 규칙은 [콘텐츠 큐레이션 설계](docs/CONTENT_CURATION.md)를 기준으로 관리합니다.

```powershell
dotnet user-secrets set --project .\SocialAI.Worker 'ConnectionStrings:SocialAI' 'Server=YOUR_SERVER;Database=SocialAI;User Id=YOUR_USER;Password=YOUR_PASSWORD;Encrypt=True;TrustServerCertificate=False'
dotnet ef database update --project .\SocialAI.Worker --startup-project .\SocialAI.Worker
```

초기 및 큐 확장 Migration은 `SocialAI.Worker/Data/Migrations`에 포함되어 있습니다. Worker는 운영 시작 시 자동 Migration을 실행하지 않습니다.

## 대화 기록 import와 일일 큐

ChatGPT/Codex 기록은 계정에 몰래 접근하지 않고 사용자가 내려받은 export 또는 로컬 로그를 입력으로 받습니다. 파일 또는 디렉터리 경로를 설정하고 `Enabled`를 켜면 JSON, JSONL, Markdown, TXT를 읽습니다.

```json
{
  "ConversationImport": {
    "Enabled": true,
    "ChatGptPaths": [ "C:/Users/USER/Downloads/chatgpt-export" ],
    "CodexPaths": [ "C:/Users/USER/.codex/exports" ]
  }
}
```

기본 큐레이터는 17:30에 당일 기술 활동을 분석하고, 관련 활동을 묶어 최대 4개만 `CONTENT`에 예약합니다. 예약 시각은 `Asia/Seoul` 기준 18:00, 19:00, 20:00, 21:00이며 후보가 부족하면 남은 슬롯은 비워 둡니다. `DryRun=true`에서는 게시 API를 호출하지 않고 예약 문서만 생성합니다.

```powershell
dotnet run --project .\SocialAI.Worker
Get-ChildItem .\output\$(Get-Date -Format yyyy-MM-dd)
```

`ContentType`은 ProblemSolving, Learning, Architecture, AIUsage, DevTip, Retrospective 중 적합한 유형으로 기록하며, 적합하지 않은 활동은 게시하지 않습니다. 원문에 없는 성과·수치·결과를 만들지 않습니다.

## Secret과 환경변수

환경변수는 .NET의 `__` 구분자를 사용합니다. 예: `GitHub__Token`, `AI__ApiKey`. `.env.example`은 이름만 보여주는 샘플이며 Worker가 `.env` 파일을 직접 읽지는 않습니다.

저장소 전체 Secret의 중앙 보관 기준과 runtime별 주입 위치는 [Secret 관리 기준](docs/SECRETS.md)을 따릅니다. 사람이 관리하는 원본은 Bitwarden의 `personal-ai-content-agent` 항목이며, 실제 토큰과 키 값은 Markdown이나 Git에 기록하지 않습니다. .NET runtime의 기존 저장 절차는 [호환 안내](docs/SECRETS_MANAGEMENT.md)를 참고하세요.

| 설정 | 용도 | 필수 시점 |
| --- | --- | --- |
| `ConnectionStrings__SocialAI` | SQL Server 연결 | DB 작업 |
| `GitHub__UserName` | 수집할 GitHub 사용자 | 수집 |
| `GitHub__Token` | private/rate limit 확장용 token | 필요 시 |
| `GitHub__IncludePrivateRepositories` | private event 수집 여부, 기본 `false` | 선택 |
| `AI__Endpoint` | OpenAI-compatible chat completion endpoint | 콘텐츠 생성 |
| `AI__ApiKey` | Cloud LLM key | 콘텐츠 생성 |
| `AI__Model` | 모델 이름 | 콘텐츠 생성 |
| `Threads__ClientId` / `Threads__ClientSecret` | OAuth 앱 정보, 현재 token 발급 자동화는 TODO | 연동 준비 |
| `Threads__AccessToken` | `threads_content_publish` 권한 사용자 token | Threads 게시 |
| `X__ClientId` / `X__ClientSecret` | OAuth 앱 정보, 현재 token 발급 자동화는 TODO | 연동 준비 |
| `X__AccessToken` | 쓰기 권한 사용자-context token | X 게시 |

PowerShell 현재 프로세스에 설정하는 예:

```powershell
$env:GitHub__UserName = 'YOUR_GITHUB_USER'
$env:GitHub__Token = 'YOUR_TOKEN'
$env:AI__ApiKey = 'YOUR_KEY'
$env:AI__Model = 'YOUR_MODEL'
```

실제 Secret이 들어간 `appsettings.Local.json`, `appsettings.Production.json`, `.env*`, `secrets.json`은 `.gitignore` 대상입니다. 토큰과 게시 본문은 로그에 기록하지 않습니다.

## Phase 2: SNS 연결부터 수동 검증

자동 게시를 켜기 전에 작은 테스트 문구로 각 공식 API 연결을 먼저 확인합니다. 이 명령은 DB와 AI를 사용하지 않고 해당 플랫폼 API를 실제 호출합니다.

```powershell
dotnet user-secrets set --project .\SocialAI.Worker 'Threads:AccessToken' 'YOUR_THREADS_USER_TOKEN'
dotnet run --project .\SocialAI.Worker -- --publish-platform Threads --text 'SocialAI Threads 연결 테스트입니다.'

dotnet user-secrets set --project .\SocialAI.Worker 'X:AccessToken' 'YOUR_X_USER_ACCESS_TOKEN'
dotnet run --project .\SocialAI.Worker -- --publish-platform X --text 'SocialAI X 연결 테스트입니다.'
```

Threads 구현은 공식 흐름대로 현재 `POST https://graph.threads.net/me/threads`에서 TEXT 컨테이너를 만든 뒤 `POST /me/threads_publish`를 호출합니다. base URL은 Options로 관리하고, `Threads:ApiVersion`은 향후 공식 문서가 버전 경로를 요구할 때만 설정하도록 기본값을 비워 두었습니다. [Meta 공식 Threads API Postman 문서](https://www.postman.com/meta/threads/documentation/dht3nzz/threads-api)

X 구현은 사용자-context OAuth token으로 `POST https://api.x.com/2/tweets`에 `{ "text": "..." }`를 보냅니다. 앱에 쓰기 권한과 필요한 scope가 있어야 하며 이용 등급/비용/제한은 X Developer Portal에서 현재 정책을 다시 확인해야 합니다. [X 공식 문서 저장소](https://github.com/xdevplatform/docs/blob/main/x-api/posts/manage-tweets/introduction.mdx)

클라이언트 ID/Secret만으로 게시할 수는 없습니다. 각 서비스의 공식 OAuth 절차를 거쳐 사용자 access token을 발급해야 합니다. 임의의 token이나 로그인 자동화/Selenium은 사용하지 않습니다.

## GitHub 수집

`GitHubActivityCollector`는 `GET /users/{user}/events`의 최근 이벤트를 읽습니다. 공개 이벤트만 수집하는 것이 기본값입니다. private repository를 켤 경우 원문이 DB와 Cloud LLM 입력에 들어갈 수 있으므로 회사 코드나 비밀 저장소에는 사용하지 마십시오.

현재 이벤트 API의 최근 100건만 읽으므로 매우 활동량이 많거나 정확한 commit 단위 이력이 필요하면 repository별 pagination collector를 별도로 추가해야 합니다. 수집 중복은 DB의 `(SOURCE, SOURCE_ID)` unique index로 최종 차단합니다.

## Cloud LLM 설정

`IContentAnalyzer`로 호출부와 공급자 구현을 분리했습니다. 현재 `CloudContentAnalyzer`는 OpenAI-compatible Chat Completions 요청/응답 계약을 사용하며 `response_format=json_object`를 요청합니다.

```powershell
dotnet user-secrets set --project .\SocialAI.Worker 'AI:Endpoint' 'YOUR_CHAT_COMPLETIONS_ENDPOINT'
dotnet user-secrets set --project .\SocialAI.Worker 'AI:ApiKey' 'YOUR_KEY'
dotnet user-secrets set --project .\SocialAI.Worker 'AI:Model' 'YOUR_MODEL'
```

다른 JSON 계약을 쓰는 공급자는 `IContentAnalyzer` 구현을 추가하면 됩니다. JSON 파싱 실패, 필수 필드 누락, API 오류는 실패로 기록되고 해당 Activity는 처리 완료로 바꾸지 않아 다음 실행에서 다시 시도할 수 있습니다.

## Scheduler

```json
{
  "SocialPosting": {
    "Enabled": true,
    "ThreadsEnabled": true,
    "XEnabled": true,
    "DryRun": true,
    "ActivityCollectTime": "08:00",
    "CurationTime": "17:30",
    "ThreadsPostTimes": [ "18:00", "19:00", "20:00", "21:00" ],
    "XPostTimes": [ "18:00" ],
    "Timezone": "Asia/Seoul",
    "PollingSeconds": 30
  }
}
```

모든 시각은 `Timezone` 기준이며 서버가 UTC여도 `Asia/Seoul`로 변환합니다. 스케줄러는 해당 분에 한 번 실행하고, 한 프로세스 실행 중 같은 작업을 같은 날 다시 실행하지 않습니다. 서버가 예약 분 전체에 내려가 있었다면 catch-up하지 않으므로 운영 단계에서는 알림 또는 영속 스케줄 상태를 추가해야 합니다.

## Worker 실행

```powershell
dotnet run --project .\SocialAI.Worker
```

처음에는 `SocialPosting:Enabled=false`로 실행 로그와 설정 검증만 확인하십시오. DB Migration, 플랫폼별 수동 게시, GitHub/LLM 설정을 각각 확인한 뒤 마지막에 자동 실행을 켭니다.

## 안전장치와 알려진 한계

- 빈 글, 너무 짧은 글, 플랫폼 최대 길이 초과, 같은 내용 hash, 설정된 금지어를 차단합니다.
- `sk-...`, GitHub token, Bearer token, connection-string password, private IPv4 패턴을 전처리/최종 검증합니다.
- 정규식 기반 검사는 모든 개인정보와 사내 정보를 판별할 수 없습니다. private repository 수집은 기본적으로 꺼져 있습니다.
- 401/403은 설정 문제로 보고 자동 재시도하지 않습니다. 408/429/5xx/timeout/network 오류만 최대 3회 재시도합니다.
- 외부 게시 성공 직후 DB 기록 전에 프로세스가 죽으면 원격 게시와 DB 상태가 어긋날 수 있습니다. 실제 운영 전에는 게시 직전 attempt 기록과 수동 대사 절차를 추가하는 것이 좋습니다.
- Threads/X API와 가격 정책은 바뀔 수 있습니다. base URL/version은 설정으로 분리했지만 운영 전 공식 문서를 다시 확인해야 합니다.

## Local LLM BETA 계획

`AI:Mode=LocalHybrid`는 향후 `Raw Activity → 로컬 분류/요약/민감정보 제거 → Cloud LLM 최종 작성` 경로를 위한 예약값입니다. 현재 선택하면 명시적인 `NotSupportedException`으로 중단합니다. 로컬 모델의 입력 계약, 품질 기준, 장애 시 fallback, 개인정보 경계를 정한 뒤 구현합니다.

## 권장 진행 순서

1. `dotnet build`, `dotnet test`, DB Migration 적용
2. Threads 수동 테스트 글 1건 게시와 원격 계정 확인
3. X 수동 테스트 글 1건 게시와 원격 계정 확인
4. GitHub 수집 후 `ACTIVITY` 데이터 확인
5. Cloud LLM 연결 후 `CONTENT`과 안전 검사 확인
6. `SocialPosting:Enabled=true`로 예약 실행 연결
7. 운영 로그, token 갱신, 장애 대사 절차 안정화
