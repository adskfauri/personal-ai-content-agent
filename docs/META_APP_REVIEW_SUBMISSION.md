# burger.ai · Meta Threads App Review 준비 자료

검토 기준일: 2026-10-15

이 문서는 현재 저장소의 Worker·Growth Studio 구현을 기준으로 만든 제출 초안이다. 실제 App Review 제출이나 Meta 앱 설정 변경은 완료된 것으로 간주하지 않는다. 운영자 신원·연락처와 심사자 접근 방법이 미확정이므로 제출 전 확인이 필요하다.

## 구현된 기능과 경계

- Threads 연결 확인은 `GET /v1.0/me?fields=id`를 호출하고, 응답의 계정 ID·사용자명은 보관하지 않는다.
- 키워드 레이더 검색은 관리자가 Growth Studio에서 TOP 또는 RECENT을 직접 눌렀을 때 Threads API를 호출한다. 검색 요청 자체가 게시·좋아요·팔로우·답글을 실행하지 않는다.
- 검색 결과 중 공개 게시물 ID, 사용자명, permalink, 본문, 게시·수집 시각과 로컬 상태를 D1 `growth_trend_items`에 저장한다.
- 결과 개별 삭제와 전체 삭제는 해당 검색 결과 및 `entity_type='trend_item'`인 상태 이벤트만 지운다. 복사되어 별도 저장된 추천·초안·후보·예약·게시 이력은 보존한다.
- Threads 게시 권한은 기존 게시 승인·예약 흐름에서 사용한다. 이번 검수 자료 준비 작업은 실제 게시하지 않는다.
- 현재 UI에는 Threads OAuth 연결 흐름이 없고, 운영 Worker Secret으로 설정된 토큰을 사용한다. 검수자가 앱 안에서 독립적으로 Threads 계정을 연결할 수 있는 단계는 구현되지 않았다.
- 관리 API는 현재 Google 관리자 인증 설정으로 보호된다. Meta 검수자의 로그인 자격/테스트 접근은 준비되지 않았다.

## 권한별 요청 사유 초안 (English)

### `threads_basic`

> We use `threads_basic` to verify that the administrator's Threads account is connected and to authorize the account-scoped Threads API requests explicitly initiated from SocialAI. The connection check reads the account ID only for the response and does not persist the profile ID or username. SocialAI does not use this permission to build user profiles or to access unrelated account data.

### `threads_keyword_search`

> SocialAI's Growth Studio lets its administrator manually search public Threads posts by a saved keyword using TOP or RECENT search. The permission is used only after the administrator presses a search action. Results are shown as research references for the administrator's content planning; the app does not automatically like, follow, reply to, or repost search results. Search results are stored in the administrator's D1 database until the administrator deletes an individual result or all saved search results. Copies separately saved into drafts or candidates are not removed by deleting the source search result.

### `threads_content_publish` (기존 게시 권한을 재요청해야 하는 경우에만)

> SocialAI publishes only a final post that has been reviewed and approved by its administrator through the existing scheduling workflow. This permission is not used to publish search results automatically. The current review preparation does not perform a live post.

요청할 권한은 현재 실제 사용 목적에 필요한 권한으로 한정하고, 이미 승인된 권한은 불필요하게 다시 요청하지 않는다.

## 검수자 기능 확인 절차 초안

1. 검수용으로 별도 준비한 테스트 환경에 접속해 제공된 검수 계정으로 로그인한다.
2. Growth Studio를 켜고 탐색 탭에서 키워드 레이더를 연다.
3. 사전 제공된 공개 키워드를 선택하고 TOP 검색을 실행한다. API 결과의 공개 게시물, 사용자명, 링크와 시각을 확인한다.
4. 같은 키워드로 RECENT 검색을 실행하고 결과가 갱신되는지 확인한다.
5. 하나의 결과를 삭제해 목록에서 사라지는지 확인한다.
6. 남은 결과 전체 삭제를 실행해 확인 대화상자와 성공 결과를 확인한다.
7. 검색/삭제를 수행해도 Threads에 게시·답글·좋아요·팔로우가 자동으로 발생하지 않는 것을 확인한다.

**현재 제출 차단점:** 현재 운영 UI의 관리자 로그인이 검수자에게 제공되지 않았고, 앱 내 Threads OAuth 연결 흐름도 없다. 403 `threads_app_review_required` 상태에서는 공개 게시물 검색 단계가 실제로 성공하는 것을 시연할 수 없다. Meta가 검수용 테스트 계정이나 영상 제출을 허용하는 정확한 요건을 콘솔에서 확인하고, 안전한 별도 테스트 접근을 준비하기 전까지 위 절차를 완료된 검수 경로로 주장하지 않는다.

## 시연 영상 녹화안

1. SocialAI가 개인용 관리 도구임을 소개하고 Growth Studio의 수동 검색 안내를 화면에 보인다.
2. 키워드 등록 후 검색 전에는 Threads API 검색이 실행되지 않는다는 점을 보여준다.
3. 검수 가능한 테스트 권한이 활성화된 뒤 TOP 검색과 RECENT 검색 각각의 실제 결과 화면을 녹화한다.
4. 결과 카드에 게시물 링크가 표시되고, 개별 삭제 및 전체 삭제 확인 절차를 보여준다.
5. 후보/예약 게시 기능은 별도 승인 흐름임을 설명하고, 영상에서는 실제 게시를 실행하지 않는다.

403이 해소되기 전에는 검색 성공 장면을 녹화하거나 Mock 결과를 실제 Meta API 결과인 것처럼 제출하지 않는다.

## 제출 전 운영자 확인 사항

- 개인정보처리자 실제 성명 또는 법인명
- 책임자 국가 및 유효한 개인정보 문의처
- 개인정보처리방침·데이터 삭제 URL 공개 후 Meta 앱 설정의 URL 반영
- 앱 아이콘·카테고리·플랫폼 설정 완료 여부 확인
- `threads_keyword_search`의 현재 접근 수준 및 App Review 제출 가능 표시 확인
- 검수자 로그인/Threads 계정 연결 방식과 필요한 안전한 테스트 자격 준비
- 실제 TOP/RECENT 검색 시연 영상
- Meta가 요구하는 법적 진술 및 데이터 처리 답변을 사실에 근거해 운영자가 직접 확인

개인정보처리방침과 데이터 삭제 안내 페이지는 운영자 신원·문의처를 임의로 만들지 않으며, 이 필드가 채워지기 전에는 제출 완료로 표시하지 않는다.

## 테스트 토큰 및 역할 제거

접근성 정보에 노출된 기존 테스트 토큰은 사용하지 않는다. Meta 개발자 콘솔의 테스트 토큰 안내는 해당 테스트 사용자의 Threads Tester 역할을 제거하는 것을 무효화 방법으로 안내했다. 토큰 개별 폐기 endpoint는 현재 확인된 Meta 공식 Threads API/Postman 자료에서 찾지 못했다. 역할 제거는 테스트 사용자의 해당 앱 테스트 접근을 끊는 조치이며, 운영용 Worker Secret의 별도 토큰·운영 게시 흐름과는 분리된다.

2026-10-15 최신 확인에서 `not_only.burger_dev`는 여전히 앱 역할 표에 `Threads 테스터`로 표시됐다. 삭제 확인 후 Meta가 앱 소유자 계정 비밀번호 재입력을 요구해 제거 절차가 완료되지 않았다. 따라서 노출된 테스트 토큰의 무효화도 아직 확인되지 않았다. 사용자가 재인증·제출을 마친 뒤 역할 목록에서 계정이 사라진 것을 확인해야 무효화 완료로 기록한다. 운영 Worker 토큰은 변경하지 않는다.

## Meta 콘솔에서 확인된 것과 아직 확인하지 못한 것

- `threads_keyword_search` 권한을 앱에 추가하는 것과 Advanced Access/App Review 승인은 서로 다르다. 기존 실제 검색 오류는 `threads_app_review_required`였으며, 현재 심사 승인됐다고 주장할 수 없다.
- 콘솔의 Tech Provider 설명은 앱 검수에서 더 높은 접근 수준을 요청하려는 제공자 흐름에 관한 것이다. 이 설명만으로 개인 앱의 모든 기본 검수에 Tech Provider 등록이 필수라고 단정하지 않는다.
- 다만 이 앱에서 권한을 App Review에 추가하려고 열었던 Meta 모달에는 “To add a permission or feature to App Review, become a Tech Provider”라고 표시됐고, Access Verification 요건과 Tech Provider 식별 후 되돌릴 수 없다는 경고가 함께 있었다. 반면 Meta 공식 Developer News 목록은 “Retiring Access Verification for Tech Provider Apps”라는 공지를 현재 표시하며, 설명에는 Tech Provider 온보딩에서 Access Verification이 더는 필요하지 않다고 적혀 있다. 두 Meta 표면의 안내가 일치하지 않으므로, 비밀번호 재인증 뒤 앱의 최신 콘솔 상태를 다시 확인해야 한다. Tech Provider 전환은 비가역 경고가 있어 임의로 진행하지 않았다.
- 2026-10-15 Meta 콘솔에서 개인정보처리방침 URL과 데이터 삭제 안내 URL을 운영 공개 페이지로 저장했다. 저장 성공 토스트와 입력값을 확인했다. 저장 직전 제출 부적격 목록에는 1024x1024 앱 아이콘, 개인정보처리방침 URL, 앱 카테고리가 표시됐으므로 페이지를 새로고침한 뒤 남은 목록을 다시 확인해야 한다.
- 같은 화면에서는 현재 연결된 플랫폼 설정을 확인할 수 없었다. Meta의 `플랫폼 추가` 조작이 필요할 수 있으나 실제 앱 형태에 맞는 플랫폼 선택 전에는 임의로 추가하지 않는다.
- App Review 화면에는 `threads_content_publish`, `threads_keyword_search`, `threads_basic`가 새 요청으로 올라와 있으나 제출되지 않았다. 검수 제출 버튼은 비활성화 상태다.
- 제출 초안의 인증 단계는 인증된 비즈니스 포트폴리오 연결을 요구하며, 현재 연결 선택은 비어 있다. Meta 안내상 포트폴리오가 없다면 새로 만들고 인증해야 하고, 전체 관리 권한이 있는 사람만 진행할 수 있다. 포트폴리오 생성·인증은 법인/신원 정보를 확정하지 않고 진행하지 않는다.
- 개인 Meta 개발자 계정은 앱을 관리하고 포트폴리오의 관리자가 될 수 있지만, 이 앱의 현재 제출 화면이 요구하는 `인증된 비즈니스 포트폴리오` 자체를 개인 개발자 계정만으로 대체할 수는 없다. 개인 개발자 신분이나 앱 관리자 역할은 사업체/포트폴리오 검증을 증명하지 않는다. 실제 등록 사업자·개인사업자 등 Meta가 인정하는 근거가 있는 경우에만 그 사실과 일치하는 자료로 검증을 신청할 수 있다. 현재 확인된 콘솔 흐름에는 신원 확인만으로 이 제출 게이트를 우회하는 선택지가 보이지 않았다.
- 초안 단계는 앱 설정 25%, 인증·허용되는 사용 방법·데이터 처리·검수자 지침은 0%로 표시됐다. 실제 검수 계정 접근, 데이터 처리 진술 및 검수자 지침을 확정해야 하므로 제출하지 않았다.
- 앱 역할 화면에는 `not_only.burger_dev`가 Threads 테스터로 남아 있다. 사용자가 역할 제거를 확인했고 Meta도 계정 비밀번호 재입력을 요구했으나, 자격 증명은 사용자가 직접 입력해야 하므로 실제 제거는 아직 완료되지 않았다. 운영 Worker 토큰은 변경하지 않았다.
- 앱 아이콘(1024×1024), 카테고리, 플랫폼 연결 여부는 현재 확인 기록상 완료 증거가 없다. 개인정보처리방침·데이터 삭제 URL은 저장 성공을 확인했으나, 이후 페이지를 새로고침한 상태에서 앱 기본 설정의 필수 항목/검수 제출 준비 상태를 다시 읽어 확정해야 한다.
