# ADR 0002: 승인 기반 fail-closed 게시

상태: Accepted

## 결정

후보의 기본 상태는 `PENDING`이다. `APPROVED`이면서 예약 시각이 지났고 위험도가 Safe/Review인 후보만 게시할 수 있다. `PENDING`, `REJECTED`, `SENSITIVE`, `BLOCKED`는 게시하지 않는다.

게시 전 `(candidate, platform)` 잠금을 Table Storage에 원자적으로 추가하여 동일 후보 중복 게시를 방지한다. 모바일 편집·합치기 결과도 서버에서 다시 sanitizer를 통과한다. 기본 모드는 `DRY_RUN`이며 LIVE는 승인된 GitHub Environment 배포 입력으로만 활성화한다.

## 결과

- 자동 생성만으로 외부 게시되지 않는다.
- 원본 후보와 parent candidate ID를 보존한다.
- 외부 API 성공 후 상태 기록 전 프로세스가 종료되는 극단적 경우는 운영 대사 대상이다.
