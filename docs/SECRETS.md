# Secret 관리 기준

이 문서는 `personal-ai-content-agent` 저장소에서 사용하는 자격 증명의 이름, 용도, 실행 시 주입 위치만 기록한다. 실제 값은 이 저장소, 문서, 채팅, 터미널 출력에 기록하지 않는다.

## 기준

- 사람이 관리하는 원본 보관소(Source of Truth)는 Bitwarden의 `personal-ai-content-agent` Secure Note 또는 Secret 항목이다.
- Cloudflare, GitHub Actions, 로컬 설정은 실행을 위한 사본이다. 값을 새로 발급하거나 갱신하면 Bitwarden 항목도 갱신한다.
- Cloudflare Worker Secret 값은 조회할 수 없을 수 있다. 이름만 확인하고, 이미 등록된 값은 추측하거나 새 값으로 덮어쓰지 않는다. 값을 복구할 수 없을 때만 승인된 회전 절차를 진행한다.
- 로컬 Cloudflare Worker에서 필요한 값만 `cloudflare/.dev.vars`에 둔다. 이 파일은 `.gitignore` 대상이며 Git에 추가하지 않는다. 예시 파일에는 이름과 설명만 둔다.
- Cloudflare 배포 자격 증명은 Worker runtime 설정에 넣지 않는다. GitHub Actions에서는 `production` Environment secret을 사용하고, 개발 PC에서는 `wrangler login`을 우선 사용한다. 별도 API Token을 쓸 때만 현재 셸의 환경변수로 주입한다.
- .NET 앱의 로컬 실행 사본은 해당 앱의 .NET User Secrets에 둔다. 이는 Bitwarden 원본을 대체하지 않는다.
- 새 값을 만들거나 발견하면 용도와 실제 소비 위치를 확인하고, 운영 등록과 필요한 로컬 등록을 구분한다. 문서에는 변수명과 설명만 추가하고 값은 추가하지 않는다.

## 자격 증명 목록

| 변수 또는 설정 | 용도 | 운영 저장 위치 | 로컬 실행 위치 | Bitwarden 중앙 백업 |
| --- | --- | --- | --- | --- |
| `GOOGLE_CLIENT_ID` | Google OAuth Client 식별 | Cloudflare Worker Secret | `cloudflare/.dev.vars` (로컬 OAuth를 사용할 때) | `personal-ai-content-agent` |
| `GOOGLE_CLIENT_SECRET` | Google OAuth 코드 교환 | Cloudflare Worker Secret | `cloudflare/.dev.vars` (로컬 OAuth를 사용할 때) | `personal-ai-content-agent` |
| `ADMIN_GOOGLE_EMAIL` | Google OAuth 관리자 계정 제한 | Cloudflare Worker Secret | `cloudflare/.dev.vars` (로컬 OAuth를 사용할 때) | `personal-ai-content-agent` |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions 배포 대상 계정 | GitHub `production` Environment secret | 배포 세션의 환경변수 (필요할 때만) | `personal-ai-content-agent` |
| `CLOUDFLARE_API_TOKEN` | Cloudflare 배포 API 인증 | GitHub `production` Environment secret | `wrangler login` 사용; Token 배포 시 현재 셸 환경변수 | `personal-ai-content-agent` |
| `THREADS_ACCESS_TOKEN` | Cloudflare Worker의 Threads 게시 | Cloudflare Worker Secret | `cloudflare/.dev.vars` (필요할 때만) | `personal-ai-content-agent` |
| `VAPID_PUBLIC_KEY` | Web Push 공개키 | Cloudflare Worker binding (현재 등록 방식을 유지) | `cloudflare/.dev.vars` (Push 로컬 테스트 시) | `personal-ai-content-agent` |
| `VAPID_PRIVATE_KEY` | Web Push 서명용 개인키 | Cloudflare Worker Secret | `cloudflare/.dev.vars` (Push 로컬 테스트 시) | `personal-ai-content-agent` |
| `TELEGRAM_BOT_TOKEN` | Telegram Bot API 인증 | Cloudflare Worker Secret | `cloudflare/.dev.vars` (Telegram 사용 시) | `personal-ai-content-agent` |
| `TELEGRAM_CHAT_ID` | Telegram 수신 대상 식별 | Cloudflare Worker variable | `cloudflare/.dev.vars` (Telegram 사용 시) | `personal-ai-content-agent` |
| `ADMIN_KEY` | 레거시/로컬 관리자 API 인증 | Cloudflare Worker Secret | `cloudflare/.dev.vars` (필요할 때만) | `personal-ai-content-agent` |
| `COLLECTOR_KEY` | 로컬 Collector의 Worker 인증 | Cloudflare Worker Secret | Collector 사용자 설정 또는 `cloudflare/.dev.vars` (로컬 테스트 시) | `personal-ai-content-agent` |
| `PERSONAL_API_KEY` | 개인 API 인증 (사용 시) | Cloudflare Worker Secret | `cloudflare/.dev.vars` (필요할 때만) | `personal-ai-content-agent` |
| `GITHUB_TOKEN` | Worker의 선택적 GitHub API 접근 | Cloudflare Worker Secret (기능 사용 시) | `cloudflare/.dev.vars` (기능 사용 시) | `personal-ai-content-agent` |
| `BRAVE_SEARCH_API_KEY` | 관심 주제 기반 공식 출처 Web Search | Cloudflare Worker Secret (기능 사용 시) | `cloudflare/.dev.vars` (기능 사용 시) | `personal-ai-content-agent` |
| `SELF_HOSTED_AI_API_KEY` | Oracle Self-hosted Gateway와 Worker 간 인증 | Cloudflare Worker Secret 및 Oracle VM의 보호된 환경 파일 | `cloudflare/.dev.vars` (로컬 Self-hosted 연동 시) | `personal-ai-content-agent` |
| `PUBLISH_MODE` | 게시 동작 모드 | Cloudflare Worker 설정 (현재 등록 방식을 유지) | `cloudflare/.dev.vars` | `personal-ai-content-agent` |
| `Threads:ClientId`, `Threads:ClientSecret`, `Threads:AccessToken` | .NET Worker의 Threads 연동 | .NET 호스팅 환경의 Secret 주입 설정 | .NET User Secrets | `personal-ai-content-agent` |
| `X:ClientId`, `X:ClientSecret`, `X:AccessToken` | .NET 앱의 X 연동 (사용 시) | .NET 호스팅 환경의 Secret 주입 설정 | .NET User Secrets | `personal-ai-content-agent` |
| `AI:ApiKey` | .NET 앱의 외부 AI provider 연동 (사용 시) | .NET 호스팅 환경의 Secret 주입 설정 | .NET User Secrets | `personal-ai-content-agent` |
| `ConnectionStrings:SocialAI` | .NET 앱의 DB 인증 정보 | .NET 호스팅 환경의 Secret 주입 설정 | .NET User Secrets | `personal-ai-content-agent` |

`AUTH_MODE`, `PUBLISH_MODE`, `TELEGRAM_CHAT_ID`, `VAPID_PUBLIC_KEY` 같은 설정이나 공개 식별자는 비밀 자격 증명과 구분한다. 위 표는 요청에 따라 Bitwarden에도 운영 정보를 보관하는 위치를 정한 것이다. 현재 운영 binding을 확인할 수 없는 값은 이 문서를 근거로 재등록하거나 변경하지 않는다.

## 등록·갱신 절차

1. 변수의 소비 앱과 용도를 확인한다.
2. Bitwarden의 `personal-ai-content-agent` 항목에 값을 저장하거나 갱신한다. Codex는 Bitwarden에 직접 접근할 수 없으므로 값 자체를 채팅에 요청하거나 출력하지 않는다.
3. 운영에서 실제 필요한 값만 Cloudflare Worker Secret/variable, GitHub `production` Environment secret 또는 해당 호스팅 Secret 저장소에 등록한다.
4. 로컬에서 필요한 값만 해당 runtime의 로컬 저장 위치에 둔다. Worker는 `cloudflare/.dev.vars`, .NET은 User Secrets를 사용한다.
5. 이 문서의 표에는 변수명과 용도만 추가한다.
6. Git 변경사항을 확인할 때 `.dev.vars`, `.env`, 키 파일 및 Secret 값이 diff나 staging에 포함되지 않았는지 확인한다.

Cloudflare Secret의 등록 여부는 `npx wrangler secret list`로 이름만 확인한다. 이미 존재하는 항목의 값을 복구할 수 없다면 재발급·교체 전에 기존 값을 사용 중인 환경과 영향 범위를 확인하고 사용자 승인을 받는다.
