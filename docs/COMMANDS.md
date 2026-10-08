# ChatGPT + Codex 공통 자연어 명령

ChatGPT와 Codex는 같은 Command API와 같은 Queue, safety gate, Threads 게시기를 사용합니다. 각 클라이언트는 사용자의 평범한 문장을 Intent와 필요한 매개변수로 바꿔 `POST /api/commands`를 호출합니다. API는 게시 로직을 복제하지 않고 기존 Inbox, AI 생성, 후보·예약·게시 기능을 연결합니다.

## 자연어와 Intent

| 자연어 예시 | Intent | 필요한 값 | 기본 동작 |
|---|---|---|---|
| 이 대화 후보로 넣어줘 | `REGISTER_CANDIDATE` | `source` | AI가 Threads 후보 하나를 만들고 Pending Queue에 등록합니다. 예약·게시하지 않습니다. |
| 이거 오늘 8시에 올려줘 | `SCHEDULE_POST` | `source` 또는 `candidateId`, `scheduledAt` | 생성 후 Safety 검사와 예약을 진행합니다. 시간 생략 시 다음 빈 KST 슬롯을 씁니다. |
| 이 내용 알아서 좋은 시간에 올려줘 | `AUTO_SCHEDULE` | `source` 또는 `candidateId` | 기존 Smart Queue의 점수·중복·위험도·주제 균형·일일 한도를 적용해 예약합니다. 기준에 못 미치는 후보는 보류 사유를 반환합니다. |
| 이 대화 3개로 나눠서 30분 간격으로 올려줘 | `AUTO_SCHEDULE` | `source`, `count: 3`, `intervalMinutes: 30` | 독립 후보를 만든 뒤 30분 간격으로 예약합니다. 안전·점수·중복·일일 한도 검사를 모두 통과한 글만 예약합니다. |
| 지금 올려줘 | `PUBLISH_NOW` | `source` 또는 `candidateId` | 새 소재면 글을 만든 뒤 게시 경로를 실행합니다. `DRY_RUN`에서는 실제 게시하지 않습니다. |
| 이 대화에서 3개 뽑아줘 | `SPLIT_CONTENT` | `source`, `count`(2~4) | 정확히 요청한 수의 겹치지 않는 후보를 만듭니다. 기본 개수는 3입니다. |
| 1번과 3번 합쳐줘 | `MERGE_CONTENT` | `candidateIds` | 2~6개 후보를 하나로 다시 쓰고, 원본 후보는 기본적으로 보존합니다. |
| 이 글 첫 문장 더 세게 다시 써줘 | `REGENERATE_CONTENT` | `candidateId`, 선택 `instruction` | 같은 후보 내용을 다시 생성하고 예약은 Pending으로 되돌립니다. |
| 오늘 9시 예약 취소해줘 | `CANCEL_POST` | `dateKst`, `timeKst` 또는 `candidateId` | 예약을 취소합니다. 대상이 여러 개면 후보 목록을 돌려줘 선택을 받습니다. |
| 이 후보 건너뛰어 | `SKIP_CONTENT` | `candidateId` 또는 `candidateIds` | Pending/예약 후보를 건너뜁니다. |
| 오늘 자동게시 멈춰 | `PAUSE_AUTOMATION` | 없음 | 오늘 KST 날짜의 자동 게시를 정지합니다. |
| 자동게시 다시 켜 | `RESUME_AUTOMATION` | 없음 | 오늘의 긴급 정지를 해제합니다. |
| 오늘 뭐 올라가? | `GET_SCHEDULE` | 선택 `dateKst` | 해당 날짜의 예약 제목과 KST 시각만 간단히 반환합니다. 기본은 오늘입니다. |
| 지금 상태 알려줘 | `GET_STATUS` | 없음 | 오늘 처리량과 자동화 정지 상태를 간단히 반환합니다. |

Threads 글은 현재 프로젝트의 플랫폼 제한에 따라 **500자 이하**로 검증합니다. 이는 요청서의 800자 상한보다 엄격한 실제 게시 한도입니다. 원문에 Secret·개인정보·차단된 내부 이름이 있으면 가린 뒤에도 원본 위험 수준을 유지합니다. BLOCK은 AI 생성과 게시를 막고, CHECK는 감지한 항목을 마스킹한 뒤 기존 안전 검사 결과에 따라 진행합니다.

## API 계약

현재 운영 Endpoint: `https://personal-ai-content-agent.adskfauri.workers.dev/api/commands`

```http
POST /api/commands
Content-Type: application/json
X-SocialAI-Key: <PERSONAL_API_KEY>
```

```json
{
  "intent": "SCHEDULE_POST",
  "sourceType": "Codex",
  "source": "공유할 작업 내용 또는 현재 대화 요약",
  "platform": "threads",
  "scheduledAt": "2026-10-07T20:00:00+09:00"
}
```

예약 시각은 시간대가 명시된 ISO 8601이어야 합니다. ChatGPT와 Codex 어댑터 모두 한국어 시각을 `+09:00`으로 변환합니다. `dateKst`는 `YYYY-MM-DD`, `timeKst`는 `HH:mm` 형식입니다. 후보 ID로 대상을 지정하면 숫자 순서 표현을 해석하는 데 필요한 별도 확인을 줄일 수 있습니다. API는 Safety 차단, 예약 충돌, 대상 모호성을 HTTP 오류와 후보 선택지로 응답합니다.

`sourceType`은 `conversation`, `markdown`, `github`, `web`, `inbox`, `existing_candidate`, `ChatGPT`, `Codex`, `Manual` 등 확장 가능한 문자열입니다. `inbox`는 `sourceId`가 필요하고, `existing_candidate`의 원재료는 `candidateId`로 지정합니다.

## 어댑터 설정

### ChatGPT

`commands.openapi.yaml`을 GPT Action에 가져오고 배포된 Worker의 실제 HTTPS 주소를 지정합니다. API Key 인증의 헤더 이름은 `X-SocialAI-Key`입니다. `PERSONAL_API_KEY`는 Worker Secret으로 등록하고 GPT의 Action 인증 설정에 보관합니다. 키 값은 대화나 OpenAPI 파일에 넣지 않습니다. [GPT Action용 지침](CHATGPT_ACTION_INSTRUCTIONS.md)을 GPT Instructions에 추가하세요. ChatGPT Action은 사용자 계정에 연결하는 별도 설정 단계가 있으며, 저장소 코드만으로 사용자의 ChatGPT 설정까지 바꿀 수는 없습니다.

### Codex

저장소의 `AGENTS.md`가 자연어 요청을 같은 Intent로 변환하도록 안내하며, `scripts/command-api.mjs`가 동일 endpoint를 호출합니다. 기본 주소는 로컬 `http://127.0.0.1:8787`이고, 원격 Worker를 쓸 때는 `SOCIALAI_COMMAND_API_URL` 환경 변수에 배포된 HTTPS origin을 지정합니다. 개인 키는 프로세스 환경 또는 무시되는 `cloudflare/.dev.vars`에서 읽습니다. JSON payload는 stdin으로 전달합니다.

## Zero-Touch와의 연결

`AUTO_SCHEDULE`은 새로운 게시 파이프라인을 만들지 않고 기존 Smart Queue를 호출합니다. 기본 모드는 Weighted Random, 점수 기준, 중복 검사, 주제 균형, 하루 게시 한도를 적용합니다. 고정 간격 모드는 지정한 모든 후보를 안전·중복·점수·일일 한도 검사 후 간격에 맞춰 예약합니다. `PAUSE_AUTOMATION`은 기존 당일 STOP 상태를 공유하므로 두 클라이언트의 정지 상태가 같습니다. Dashboard는 Queue 확인·고급 설정·복구용으로 유지됩니다.

게시 실패는 `publication_attempts`에 남습니다. 명확하게 거절된 재시도 가능 응답은 최대 3회의 전체 게시 시도와 각 시도 안의 최대 3회 API 재시도 범위에서 다시 예약합니다. Threads가 게시 결과를 확정할 수 없는 응답은 중복을 막기 위해 자동 재시도하지 않고 `Uncertain`으로 보관합니다.

`AUTO_SCHEDULE`에 `intervalMinutes`를 지정하면 후보 2~4개(기본 3개)를 5분~24시간 간격으로 예약합니다. 첫 글은 다음 비어 있는 기본 KST 슬롯부터 시작하고, 예약 충돌이나 일일 한도 초과는 후보별 미예약 사유로 반환합니다.
