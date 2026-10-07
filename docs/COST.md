# 완전 무료 운영 기준

## 선택한 구성

- Cloudflare Workers Free: API, PWA 정적 파일, Threads 호출
- Cloudflare D1 Free: 활동, 후보, 승인 이력, 게시 잠금, Push 구독
- Workers AI Free: 근거 기반 글 작성
- Workers Cron Triggers: 매분 예약 확인, 30분 주기 auto queue/Gap Filler, 매일 Threads 인사이트 수집
- Web Push 우선, Telegram Bot fallback
- GitHub Actions 무료 제공량 안에서 수동 배포

Azure 체험 크레딧, Azure 구독, 유료 VM, 유료 DB, 유료 컨테이너 레지스트리는 사용하지 않는다.

Web Search는 선택 기능이다. Brave Search API는 별도 플랜/사용량이 적용될 수 있으므로 비용 확인 전에는 API 키를 등록하지 않아도 된다. 키가 없으면 해당 fallback만 건너뛰며 나머지 Worker 자동화는 동작한다.

## 2026-10-06 기준 무료 hard cap

| 기능 | Free 한도 | 초과 시 |
| --- | --- | --- |
| Workers 요청 | 100,000회/일 | 요청 실패, 자동 과금 없음 |
| Worker CPU | 요청당 10ms | 해당 요청 실패 |
| Cron Trigger | 계정당 5개 | 추가 생성 불가 |
| D1 읽기 | 5,000,000 rows/일 | 자정 UTC까지 query 실패 |
| D1 쓰기 | 100,000 rows/일 | 자정 UTC까지 query 실패 |
| D1 저장공간 | 계정 전체 5GB, DB당 500MB | 추가 쓰기 실패 |
| Workers AI | 10,000 Neurons/일 | 추가 AI 호출 실패 |

무료 플랜은 기간 제한 체험판이 아니다. 유료 Workers 플랜으로 사용자가 직접 업그레이드하지 않는 한 초과 사용료가 청구되지 않고 기능이 제한된다.

- [Workers Free limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 pricing and hard limits](https://developers.cloudflare.com/d1/platform/pricing/)
- [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

## 애플리케이션 자체 가드레일

- AI 호출 기본 최대 12회/일, 배치 최대 4건이며 D1 설정에서 조정
- 업로드/선택/중복·민감정보 사전검사는 AI 호출 0회
- Cron 2개만 사용하고 Cron에서는 원재료 AI 가공 금지
- D1 query는 index와 제한된 조회 건수 사용
- 기본 `DRY_RUN`; 명시적으로 설정을 바꾸기 전에는 Threads 실게시 안 함
- AI 길이 초과 결과는 rewrite 한 번 후에도 초과하면 NeedsReview로 두며 substring 절단 금지
- D1 무료 한도 초과 시 다른 유료 서비스로 자동 fallback하지 않음
