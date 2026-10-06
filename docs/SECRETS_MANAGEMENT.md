# SocialAI Secret 관리 가이드

이 문서는 SocialAI가 사용하는 토큰·API 키·DB 연결 정보의 **이름, 저장 위치, 교체 절차**만 관리한다.
실제 비밀값은 이 문서, `README.md`, `appsettings*.json`, `.env*`, 로그에 기록하지 않는다.

## 1. 기준 원칙

- 로컬 개발: .NET User Secrets 사용
- CI/운영: 환경변수 또는 클라우드 Secret Manager 사용
- 문서에는 실제 값 대신 설정 키와 저장 위치만 기록
- 토큰을 교체할 때 기존 토큰을 문서나 로그에 복사하지 않음
- 게시 테스트는 항상 테스트 계정과 명시적인 테스트 문구로 수행

## 2. 설정 키 목록

| 설정 키 | 용도 | 로컬 저장 | 운영 이관 이름 |
| --- | --- | --- | --- |
| `Threads:AccessToken` | Threads 사용자 장기 액세스 토큰 | User Secrets | `Threads__AccessToken` |
| `Threads:ClientId` | Meta Threads 앱 ID/OAuth 준비 | User Secrets | `Threads__ClientId` |
| `Threads:ClientSecret` | Meta Threads 앱 시크릿 | User Secrets | `Threads__ClientSecret` |
| `X:AccessToken` | X 사용자 액세스 토큰 | User Secrets | `X__AccessToken` |
| `AI:ApiKey` | Cloud LLM API 키 | User Secrets | `AI__ApiKey` |
| `ConnectionStrings:SocialAI` | SQL Server 연결 문자열 | User Secrets | `ConnectionStrings__SocialAI` |

로컬 Worker의 User Secrets ID는 `SocialAI.Worker-LocalSecrets`이다. 실제 파일 경로와 값은 SDK가 관리하므로 저장소에 복사하지 않는다.

## 3. 로컬 토큰 등록

프로젝트 루트에서 실행한다.

```powershell
dotnet user-secrets set --project .\SocialAI.Worker 'Threads:AccessToken' 'PASTE_THREADS_TOKEN_HERE'
```

명령줄 기록에 토큰을 남기고 싶지 않으면 Meta 화면에서 토큰을 복사한 뒤 다음처럼 클립보드에서 한 번만 읽는다.

```powershell
$secretValue = (Get-Clipboard -Raw).Trim()
dotnet user-secrets set --project .\SocialAI.Worker 'Threads:AccessToken' $secretValue
Remove-Variable secretValue
```

User Secrets를 읽는 수동 게시 테스트는 개발 환경으로 실행한다.

```powershell
$env:DOTNET_ENVIRONMENT = 'Development'
dotnet run --project .\SocialAI.Worker -- --publish-platform Threads --text 'SocialAI Threads 연결 테스트입니다.'
```

## 4. 값 없이 등록 여부 확인

아래 명령은 토큰 값을 출력하지 않고 키 존재 여부만 표시한다.

```powershell
$secretLines = dotnet user-secrets list --project .\SocialAI.Worker 2>$null
if ($secretLines -match '^Threads:AccessToken\s*=') {
    'THREADS_SECRET_PRESENT'
} else {
    'THREADS_SECRET_MISSING'
}
```

## 5. 클라우드/운영 이관

클라우드 DB 또는 운영 실행 환경으로 옮길 때는 토큰을 DB나 Markdown 파일에 넣지 않는다.

1. Secret Manager에 `Threads__AccessToken`이라는 이름으로 등록한다.
2. Worker 실행 계정에 해당 Secret 읽기 권한만 부여한다.
3. 운영 환경에서 `DOTNET_ENVIRONMENT`와 환경변수를 설정한다.
4. 자동 게시를 켜기 전에 테스트 계정으로 수동 게시 1건을 확인한다.
5. 성공 확인 후에만 `SocialPosting:Enabled=true`를 적용한다.

환경변수 방식 예시는 다음과 같다.

```powershell
$env:Threads__AccessToken = '운영 Secret 주입값'
```

실제 운영에서는 위 값을 셸 프로필이나 소스 파일에 직접 적지 말고, 호스팅 환경의 Secret 주입 기능을 사용한다.

## 6. 토큰 교체/폐기

1. Meta 개발자 콘솔에서 기존 테스트 계정 토큰을 폐기하거나 테스터 역할을 제거한다.
2. 새 토큰을 발급한다.
3. 로컬 User Secrets 또는 운영 Secret Manager의 같은 키를 새 값으로 교체한다.
4. 테스트 게시 1건으로 새 토큰을 확인한다.
5. 기존 토큰 값을 메모·문서·로그에 남기지 않았는지 확인한다.

## 7. 현재 상태

- 앱: `burger.ai`
- Threads 테스트 계정: `not_only.burger_dev`
- 필요한 권한: `threads_basic`, `threads_content_publish`
- 현재 로컬 토큰 저장 키: `Threads:AccessToken`
- 실제 토큰 값: 이 문서와 저장소에 기록하지 않음

