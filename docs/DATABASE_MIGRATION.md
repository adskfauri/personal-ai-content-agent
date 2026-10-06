# SocialAI 데이터베이스 연결 및 이관 가이드

이 문서는 현재 로컬 DB를 사용하다가 나중에 별도 MSSQL 또는 클라우드 DB로 옮길 때 확인할 절차를 관리한다.

## 1. 현재 확인된 상태

확인일: 2026-10-06

```text
서버: (localdb)\MSSQLLocalDB
데이터베이스: SocialAI
인증: Windows 통합 인증
EF Core: 10.0.12
적용 기준 Migration: 20261006042932_DailyCurationQueue (기존 DB는 `dotnet ef database update`로 확장 적용)
```

확인된 테이블:

```text
ACTIVITY
CONTENT
PUBLISH_LOG
__EFMigrationsHistory
```

`CONTENT`에는 일일 큐를 위해 `CATEGORY`, `CONTENT_TYPE`, `PROBLEM`, `LEARNING`, `DECISION`, `SOURCE_ACTIVITY_IDS`, `SOURCE_REFERENCES`, 점수 열과 `SCHEDULED_AT`, `SEQUENCE`가 추가된다.

현재 연결 문자열은 `SocialAI.Worker/appsettings.json`의 `ConnectionStrings:SocialAI`에 있다.

## 2. 기본 원칙

- 애플리케이션 코드는 DB 주소를 직접 가지지 않는다.
- DB 변경은 `ConnectionStrings:SocialAI` 설정만 교체한다.
- 실제 ID, Password, Token은 Git에 저장하지 않는다.
- 로컬은 `appsettings.json`의 LocalDB 기본값을 사용한다.
- 외부 DB는 환경변수, User Secrets 또는 운영 Secret Store를 사용한다.
- Worker 실행 중 DB를 교체하지 않는다.
- 스키마 변경은 EF Core Migration으로 관리한다.
- Worker 시작 시 자동 Migration을 실행하지 않는다.
- 원본 DB는 이관 검증이 끝날 때까지 삭제하거나 덮어쓰지 않는다.

## 3. 연결 문자열 교체 방법

.NET 환경변수 이름:

```text
ConnectionStrings__SocialAI
```

### 로컬 LocalDB

```text
Server=(localdb)\MSSQLLocalDB;Database=SocialAI;Trusted_Connection=True;TrustServerCertificate=True
```

### 별도 MSSQL Windows 인증

```text
Server=SERVER_NAME;Database=SocialAI;Integrated Security=True;Encrypt=True;TrustServerCertificate=False
```

### 별도 MSSQL SQL 인증

```text
Server=SERVER_NAME;Database=SocialAI;User Id=SOCIALAI_USER;Password=SECRET;Encrypt=True;TrustServerCertificate=False
```

### Azure SQL SQL 인증 예시

```text
Server=tcp:SERVER_NAME.database.windows.net,1433;Initial Catalog=SocialAI;User ID=SOCIALAI_USER;Password=SECRET;Encrypt=True;TrustServerCertificate=False;Connection Timeout=30
```

PowerShell 현재 프로세스에만 적용:

```powershell
$env:ConnectionStrings__SocialAI = '실제 연결 문자열'
```

사용 후 현재 PowerShell에서 제거:

```powershell
Remove-Item Env:ConnectionStrings__SocialAI
```

주의: SQL Server 호환 DB로 옮길 때는 대부분 연결 설정과 Migration만 바꾸면 된다. PostgreSQL, MySQL 등 다른 DB 엔진으로 바꾸는 것은 연결 문자열 교체만으로 끝나지 않는다. EF Provider, Migration, SQL 타입과 인덱스를 다시 검토해야 한다.

## 4. 새 DB에 빈 스키마만 생성할 때

데이터를 가져갈 필요가 없으면 아래 순서로 진행한다.

1. 대상 DB 서버와 계정을 준비한다.
2. 대상 계정에 DB 생성 또는 스키마 변경 권한이 있는지 확인한다.
3. `ConnectionStrings__SocialAI`를 대상 DB로 설정한다.
4. Migration 적용 전 연결 대상의 서버명과 DB명을 다시 확인한다.
5. EF Migration을 적용한다.
6. 테이블과 Migration 이력을 확인한다.
7. Worker를 `SocialPosting:Enabled=false` 상태로 먼저 실행한다.

```powershell
dotnet tool restore
dotnet ef database update --project .\SocialAI.Worker --startup-project .\SocialAI.Worker
```

## 5. 기존 데이터까지 옮길 때

연결 문자열 변경만으로 기존 데이터가 자동 이동하지는 않는다. 아래 절차가 추가로 필요하다.

### 이관 전

1. Worker를 중지한다.
2. 원본 DB 백업 또는 BACPAC을 만든다.
3. 원본의 Migration 이력과 테이블별 건수를 기록한다.
4. 대상 DB가 SQL Server 호환인지 확인한다.
5. 대상 DB에 EF Migration을 적용한다.

### 데이터 복사

대상에 따라 다음 중 하나를 선택한다.

- Azure SQL: SSMS 또는 `SqlPackage`를 이용한 BACPAC 내보내기/가져오기
- SQL Server/Express: Backup/Restore 또는 BACPAC
- 일부 데이터만 이전: `SqlBulkCopy`, Import/Export Wizard 또는 검증된 별도 이관 스크립트

업무 테이블의 기본 순서:

```text
ACTIVITY
CONTENT
PUBLISH_LOG
```

`PUBLISH_LOG.CONTENT_ID`는 `CONTENT.ID`를 참조한다. ID 값을 유지해서 복사할 경우 Identity 처리와 Foreign Key 순서를 함께 확인한다.

### 이관 후 검증

1. 원본과 대상의 테이블별 건수를 비교한다.
2. `CONTENT.ID`와 `PUBLISH_LOG.CONTENT_ID` 관계가 깨지지 않았는지 확인한다.
3. `(SOURCE, SOURCE_ID)` 중복이 없는지 확인한다.
4. `CONTENT_HASH` 중복이 없는지 확인한다.
5. 게시 성공 건의 `REMOTE_POST_ID`가 유지되었는지 확인한다.
6. Worker를 자동 게시 비활성 상태로 연결한다.
7. 읽기와 저장 테스트 후 자동 게시를 켠다.

## 6. 확인용 SQL

현재 접속 대상 확인:

```sql
SELECT
    @@SERVERNAME AS SERVER_NAME,
    DB_NAME() AS DATABASE_NAME;
```

Migration 확인:

```sql
SELECT MigrationId, ProductVersion
FROM __EFMigrationsHistory
ORDER BY MigrationId;
```

테이블별 건수 확인:

```sql
SELECT 'ACTIVITY' AS TABLE_NAME, COUNT_BIG(*) AS ROW_COUNT FROM ACTIVITY
UNION ALL
SELECT 'CONTENT', COUNT_BIG(*) FROM CONTENT
UNION ALL
SELECT 'PUBLISH_LOG', COUNT_BIG(*) FROM PUBLISH_LOG;
```

참조 오류 확인:

```sql
SELECT P.ID, P.CONTENT_ID
FROM PUBLISH_LOG AS P
LEFT JOIN CONTENT AS C ON C.ID = P.CONTENT_ID
WHERE C.ID IS NULL;
```

중복 확인:

```sql
SELECT SOURCE, SOURCE_ID, COUNT_BIG(*) AS DUPLICATE_COUNT
FROM ACTIVITY
GROUP BY SOURCE, SOURCE_ID
HAVING COUNT_BIG(*) > 1;

SELECT CONTENT_HASH, COUNT_BIG(*) AS DUPLICATE_COUNT
FROM CONTENT
GROUP BY CONTENT_HASH
HAVING COUNT_BIG(*) > 1;
```

## 7. 전환 절차

```text
Worker 중지
    ↓
원본 백업 및 건수 기록
    ↓
대상 DB 생성
    ↓
EF Migration 적용
    ↓
필요 시 데이터 복사
    ↓
건수·FK·중복 검증
    ↓
ConnectionStrings__SocialAI 변경
    ↓
자동 게시 OFF 상태로 Worker 실행
    ↓
읽기·쓰기 확인
    ↓
자동 게시 ON
```

## 8. 롤백

전환 뒤 문제가 생기면 다음 순서로 되돌린다.

1. 새 DB에 연결된 Worker를 중지한다.
2. `ConnectionStrings__SocialAI`를 이전 DB 연결 정보로 되돌린다.
3. 자동 게시 비활성 상태로 Worker를 실행한다.
4. 마지막 정상 게시 로그와 미처리 Activity를 확인한다.
5. 중복 게시 가능성을 확인한 뒤 자동 게시를 다시 켠다.

이관 중 원본과 대상 Worker를 동시에 실행하지 않는다. 동시에 실행하면 같은 Activity 수집 또는 SNS 중복 게시가 발생할 수 있다.

## 9. 클라우드 전환 시 추가 확인

- 방화벽 및 허용 IP
- 암호화 연결과 인증 방식
- 최소 권한 DB 계정
- 월 비용과 무료 한도 초과 처리
- 자동 백업과 보존 기간
- 시간대는 DB 서버 시간이 아니라 애플리케이션의 `Asia/Seoul` 설정을 사용
- 연결 실패, timeout, 일시 장애 재시도 정책
- 클라우드 DB 호환성 평가
- Secret Store와 운영 환경변수 등록

## 10. 아직 미검증인 항목

- 실제 클라우드 DB 공급자
- 실제 운영 연결 문자열
- BACPAC 또는 Backup/Restore 실이관
- 데이터 정합성 비교 결과
- 클라우드 환경에서 Worker 상시 실행

클라우드 대상을 결정하면 이 문서에 공급자, 서버, 인증 방식, 이관 일자, 검증 결과를 추가한다. 실제 Secret 값은 기록하지 않는다.
