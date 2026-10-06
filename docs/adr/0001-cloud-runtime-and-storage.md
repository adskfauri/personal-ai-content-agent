# ADR 0001: Cloudflare Workers Free와 D1 Free

상태: Accepted (Azure 결정을 대체함)

## 결정

운영 API, PWA, scheduled task는 Cloudflare Workers Free로, 상태 저장은 D1 Free로 구성한다. 글 작성은 Workers AI Free binding을 사용한다.

## 이유

- 기간 제한 체험 크레딧이나 Azure 구독이 필요 없다.
- 무료 한도를 넘으면 자동 과금이 아니라 요청이 실패한다.
- 하나의 Worker가 API, 정적 PWA, Cron, AI, 외부 Threads 호출을 처리한다.
- PC가 꺼져도 이미 동기화된 데이터의 승인·예약 게시가 계속된다.

## 결과

- 운영 Cloud 부분은 TypeScript로 구현하며 기존 .NET Worker/Collector는 유지한다.
- Worker 요청당 CPU 한도에 맞춰 query와 처리량을 제한한다.
- D1과 AI 한도 초과 시 fail closed/fallback하며 유료 서비스로 자동 전환하지 않는다.
