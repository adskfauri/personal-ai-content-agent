# 콘텐츠 큐레이션 및 게시 큐 설계

## 목적

SocialAI는 대화나 개발 활동 전체를 그대로 게시하지 않는다. 하루 동안 실제로 수행한 개발 문제, 선택, 학습, 구조 설계를 기술 활동으로 추려서 관련 활동을 묶고, 공유 가치가 있는 항목만 Threads 게시 큐에 넣는다.

## 입력 경계

- GitHub 공개 이벤트는 기존 `GitHubActivityCollector`로 수집한다.
- ChatGPT/Codex는 실시간 계정 접근을 가정하지 않는다. 사용자가 내려받은 JSON/JSONL/Markdown/TXT export 또는 로컬 로그를 `ConversationImport` 경로로 넣는다.
- 개인 대화(게임, 음식, 건강, 가족, 금융, 쇼핑, 여행, 일정, 사적 고민, 잡담)는 기술 키워드가 있어도 우선 제외한다.
- 회사명, 서비스명, 직원·고객 정보, 저장소·DB·테이블·프로시저, 내부 URL/서버/IP, 티켓, 토큰·키·비밀번호·연결 문자열은 게시 후보에서 차단하거나 일반화한다.

## 일일 처리

1. `ActivityCollectTime`에 새 활동을 저장한다.
2. `CurationTime`(기본 17:30)에 당일 미처리 기술 활동을 주제별로 묶는다.
3. 각 그룹을 ProblemSolving/Learning/Architecture/AIUsage/DevTip/Retrospective 중 적합한 유형으로 분류한다.
4. TechnicalValue, ShareValue, Novelty, MarketingValue, PrivacyRisk를 계산한다.
5. 의미 중복과 기존 30일 콘텐츠 중복을 제거한다.
6. PrivacyRisk와 최소 기술·공유 가치 기준을 통과한 후보 중 최대 4개만 예약한다.
7. `CONTENT`에 `SCHEDULED_AT`, `SEQUENCE`, `SOURCE_ACTIVITY_IDS`, 점수와 원본 참조를 저장한다.

## 게시 슬롯

- 시간대: `Asia/Seoul`
- Threads: 18:00, 19:00, 20:00, 21:00
- 후보가 부족하면 빈 슬롯으로 둔다.
- 각 슬롯은 `SEQUENCE`로 하나의 큐 항목만 선택한다.
- `DryRun=true`이면 API를 호출하지 않고 `output/YYYY-MM-DD/HHmm-순번.md`에 최종 문구와 근거를 기록한다.

## 문장 원칙

- 첫 1~2줄은 문제나 배운 점을 훅으로 둔다.
- 개인 개발자 브랜딩과 약한 마케팅 맥락은 허용하지만 과장·클릭베이트는 금지한다.
- 원문에 없는 성과, 수치, 고객, 운영 결과를 만들지 않는다.
- 최종 Threads 문구에도 원본 활동과 개인정보 검사 결과를 함께 보존한다.

## 운영 전환

1. `ConversationImport`와 GitHub 입력을 연결한다.
2. `DryRun=true`로 최소 며칠간 후보·점수·차단 사유를 검토한다.
3. DB Migration을 적용하고 `CONTENT` 예약 시각과 `PUBLISH_LOG`를 점검한다.
4. 테스트 계정으로 수동 게시를 확인한 뒤에만 `DryRun=false`와 자동 게시를 켠다.
