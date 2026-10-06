# 완전 무료 운영 기준

## 선택한 구성

- Cloudflare Workers Free: API, PWA 정적 파일, Threads 호출
- Cloudflare D1 Free: 활동, 후보, 승인 이력, 게시 잠금, Push 구독
- Workers AI Free: 근거 기반 글 작성
- Workers Cron Triggers: 17:30 큐레이션과 18/19/20/21시 게시 확인
- Web Push 우선, Telegram Bot fallback
- GitHub Actions 무료 제공량 안에서 수동 배포

Azure 체험 크레딧, Azure 구독, 유료 VM, 유료 DB, 유료 컨테이너 레지스트리는 사용하지 않는다.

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

- AI 호출 최대 12회/일, 기본 글 생성 최대 4건/일
- Cron 정확히 5개만 사용
- D1 query는 index와 제한된 조회 건수 사용
- 기본 `DRY_RUN`; 명시적으로 설정을 바꾸기 전에는 Threads 실게시 안 함
- AI 무료 한도/장애 시 근거 문장을 그대로 사용하는 fallback
- D1 무료 한도 초과 시 다른 유료 서비스로 자동 fallback하지 않음
