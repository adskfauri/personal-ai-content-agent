# ADR 0004: 초기 컨테이너 레지스트리는 GHCR

상태: Accepted

## 결정

초기에는 별도 Azure Container Registry를 만들지 않고 GitHub Container Registry의 비공개 패키지를 사용한다. GitHub Actions push는 ephemeral `GITHUB_TOKEN`, Azure pull은 packages read-only token을 사용한다.

## 이유

- 개인용 프로젝트의 고정 레지스트리 비용을 줄인다.
- 소스와 이미지 권한을 같은 GitHub 계정에서 관리한다.

## 결과

- `GHCR_PULL_TOKEN`을 GitHub production Environment에서 회전해야 한다.
- 운영 규모가 커지거나 Azure-native identity pull이 중요해지면 ACR로 이관한다.
