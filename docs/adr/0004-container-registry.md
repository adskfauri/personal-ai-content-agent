# ADR 0004: 운영 컨테이너 레지스트리 미사용

상태: Superseded

## 결정

운영 경로를 Cloudflare Workers로 변경하면서 GHCR/ACR 컨테이너 이미지 배포를 사용하지 않는다. GitHub Actions는 Wrangler로 Worker bundle과 정적 asset을 직접 배포한다.

## 이유

- 컨테이너 레지스트리 credential과 고정 비용 가능성을 제거한다.
- 개인용 workload에 필요한 API/Cron/DB/AI를 Workers Free 안에서 해결한다.

## 결과

기존 Dockerfile은 .NET Cloud 구현의 이식성·로컬 검증용으로만 남고 운영 배포에는 사용되지 않는다.
