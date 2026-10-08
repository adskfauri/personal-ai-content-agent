# Cloudflare 무료 배포 가이드

운영 대상은 `adskfauri/personal-ai-content-agent`의 `cloudflare/` 프로젝트다. 기본 모드는 `DRY_RUN`이고 Cloudflare Workers Free, D1 Free, Workers AI Free만 사용한다.

## 필요한 계정

1. GitHub `adskfauri` — 이미 비공개 저장소 연결 완료
2. Cloudflare 무료 계정 — Workers Free 선택, 유료 Workers 구독 불필요
3. Meta Developer/Threads — 기존 앱과 테스트 계정
4. Google Cloud 무료 OAuth client — 운영 관리자 로그인
5. 선택: Telegram 무료 Bot

ChatGPT 로그인 세션을 서버에서 크롤링하지 않는다. 표준 Markdown을 PWA Inbox에 직접 등록하는 방식이 기본이며, 로컬 Collector는 사용자가 명시적으로 켠 경우에만 보조 수집한다. 등록·수집 자체는 Workers AI를 호출하지 않는다.

## 1. 로컬 검증

```powershell
cd cloudflare
npm ci
npm run check
npm test
npx wrangler deploy --dry-run
```

## 2. Cloudflare 로그인과 리소스 생성

```powershell
npx wrangler login
npx wrangler whoami
npx wrangler d1 create personal-ai-content-agent
```

이 저장소에는 현재 무료 D1의 `database_id`가 이미 연결돼 있다. 다른 Cloudflare 계정에서 새로 설치할 때만 마지막 명령이 출력한 ID로 `cloudflare/wrangler.jsonc`의 `database_id`를 바꾼다. 그 뒤 다음을 실행한다.

```powershell
npx wrangler d1 migrations apply DB --remote
```

## 3. Secret 등록

먼저 `scripts/New-DeploymentSecrets.ps1`로 서로 다른 관리자/수집기 키를 만든다. 값은 저장소나 Markdown에 넣지 않는다.

Web Push 키는 `cloudflare` 폴더에서 `npm run vapid`로 한 번 생성한다. 출력된 공개키만 `wrangler.jsonc`의 `VAPID_PUBLIC_KEY`에 넣고, 개인키는 아래 secret 입력 창에만 붙여넣는다.

```powershell
npx wrangler secret put ADMIN_KEY
npx wrangler secret put COLLECTOR_KEY
npx wrangler secret put PUBLISH_MODE
npx wrangler secret put THREADS_ACCESS_TOKEN
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put ADMIN_GOOGLE_EMAIL
npx wrangler secret put AUTH_MODE
```

`PUBLISH_MODE`에는 첫 배포 시 `DRY_RUN`을 입력한다. 이 값은 저장소 파일이 아니라 Cloudflare secret이므로 나중에 `npx wrangler secret put PUBLISH_MODE`를 다시 실행해 `LIVE` 또는 `DRY_RUN`으로 바꿀 수 있다. 코드 수정이나 Git commit은 필요 없다. 값이 없거나 오타가 나면 항상 `DRY_RUN`으로 동작한다.

`SELF_HOSTED_AI_API_KEY`는 Self-hosted OpenAI-compatible endpoint가 인증을 요구할 때만 Cloudflare Worker Secret으로 등록한다. API 키와 endpoint 인증정보는 D1 설정이나 브라우저에 저장되지 않는다. 대시보드 설정에서 기본 Provider/Model, 공개 HTTPS endpoint, Cloudflare fallback Provider/Model을 저장하고 연결 테스트를 실행한다. Endpoint는 `/v1` 또는 OpenAI-compatible base URL을 입력한다. Ollama 11434 포트를 인터넷에 직접 공개하지 말고, TLS를 제공하는 공개 HTTPS reverse proxy/gateway를 사용한다. Qwen/Gemma 등 실제 서버에 설치된 모델의 모델 ID를 대시보드 Model 입력란에 지정한다. Self-hosted 연결 timeout, 네트워크 실패, HTTP 5xx에만 Cloudflare fallback을 수행하며 인증/기타 4xx에는 fallback하지 않는다.

Self-hosted endpoint가 인증을 요구할 때만 별도로 실행한다.

```powershell
npx wrangler secret put SELF_HOSTED_AI_API_KEY
```

Google OAuth 웹 애플리케이션의 승인된 리디렉션 URI는 정확히 `https://<Worker 도메인>/api/auth/callback`로 등록한다. `ADMIN_GOOGLE_EMAIL`에는 허용할 단일 계정 `whktem@gmail.com`, `AUTH_MODE`에는 검증 후 `GOOGLE`을 넣는다. Worker는 Google ID Token의 서명과 issuer, audience, expiration, email, email_verified를 검증한 뒤 HttpOnly/Secure/SameSite 세션을 만든다. 운영에서 `AUTH_MODE=GOOGLE`이면 ADMIN_KEY 인증은 차단되고 Collector만 별도 `COLLECTOR_KEY`를 사용한다.

Telegram을 쓸 때만 `TELEGRAM_BOT_TOKEN`을 추가한다. VAPID 공개키/subject와 Telegram chat ID는 secret이 아니며 `wrangler.jsonc`의 vars로 관리할 수 있다.

## 4. 첫 배포

```powershell
npx wrangler deploy
```

배포 결과의 `workers.dev` URL에서 PWA를 연다. 현재 Cron은 다음과 같다.

- `* * * * *` = 매분 승인·예약된 후보 확인과 누락 복구
- `30 8 * * *` = 17:30 KST 상태 점검(자동 AI 큐레이션 없음)

AI는 Inbox의 `선택 항목 AI 가공` 버튼에서 예상 사용량을 확인하고 최종 실행한 경우에만 호출한다. Prompt 초안 저장은 AI를 쓰지 않지만 비교 테스트는 현재/초안 결과를 각각 생성하므로 기본적으로 2회 사용량이 기록된다.

## 5. GitHub Actions 배포

Cloudflare Dashboard에서 Workers Scripts Edit, D1 Edit 권한만 가진 API token을 만든다. GitHub `production` Environment에 다음 두 secret을 등록한다.

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

그 뒤 `deploy-cloudflare` workflow를 수동 실행한다. Workflow는 타입 검사, 테스트, D1 migration, Worker/PWA/Cron 배포를 순서대로 수행한다.

## 6. Collector 연결

Cloudflare가 C드라이브를 읽는 것이 아니다. 이 Windows PC에서 로컬 수집기가 다음 순서로 동작한다.

1. `%USERPROFILE%\.codex\sessions`의 새 JSONL만 읽는다.
2. 이메일, 전화번호, token, 내부 URL, DB 식별자를 PC에서 먼저 마스킹한다.
3. 마스킹을 통과한 활동만 HTTPS로 Cloudflare API에 올린다.
4. 성공한 파일 위치를 `%LOCALAPPDATA%\SocialAI\collector-state.json`에 기록한다.

실제 서버 URL을 넣어 Collector를 구성한다. 실행 중 물어보는 `COLLECTOR_KEY`는 화면에 표시되지 않으며, `%LOCALAPPDATA%\SocialAI\collector-settings.clixml`에 현재 Windows 사용자만 풀 수 있는 DPAPI 형태로 저장된다. 기본 실행은 OFF다.

```powershell
.\scripts\Install-CollectorAgent.ps1 `
  -ApiUrl 'https://personal-ai-content-agent.YOUR_SUBDOMAIN.workers.dev' `
  -IntervalMinutes 30
```

로그인 시 자동 수집을 명시적으로 켤 때만 `-EnableAutoStart`를 추가한다. 이미 설치된 에이전트는 이 스크립트 변경만으로 자동 중지되지 않으므로 운영자가 별도로 상태를 확인해야 한다.

ChatGPT 기록도 넣으려면 공식 export를 압축 해제한 폴더를 `-ChatGptExportPath`로 추가한다. Codex 기록은 자동 증분 수집되지만 ChatGPT는 공식 실시간 계정 API가 없으므로 새 export를 내려받아야 추가된다. PC가 꺼진 동안 새 대화 수집만 지연되며, 다음 실행 때 이어서 전송한다. 이미 D1에 들어간 후보 승인과 예약 실행은 Cloudflare에서 계속된다.

## 7. LIVE 전환 조건

- DRY_RUN 후보 생성, 수정, 합치기, 승인/거절 확인
- `PENDING`, `REJECTED`, `Sensitive` 후보 게시 차단 확인
- Threads 테스트 계정 실제 게시 1건 확인
- Push 또는 Telegram 알림 확인
- Cloudflare Analytics에서 Workers/D1/AI 무료 사용량 확인

전환은 코드 변경이 아니라 Cloudflare secret 변경이다.

```powershell
cd cloudflare
npx wrangler secret put PUBLISH_MODE
# 프롬프트에 LIVE 입력. 다시 차단할 때는 DRY_RUN 입력.
```
