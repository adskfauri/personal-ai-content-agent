# .NET Secret runtime 호환 안내

저장소의 사람이 관리하는 Secret 원본 보관 기준은 [docs/SECRETS.md](SECRETS.md)이며 Bitwarden의 `personal-ai-content-agent` 항목을 사용한다.

이 파일은 기존 .NET 구성과의 호환성을 설명한다. .NET 앱을 로컬에서 실행할 때만 필요한 값의 runtime 사본을 .NET User Secrets에 둘 수 있다. User Secrets는 Bitwarden을 대체하지 않으며, Secret 값을 명령줄 인수, 셸 기록, Markdown 또는 Git에 넣지 않는다.

`Threads:AccessToken`, `Threads:ClientId`, `Threads:ClientSecret`, `X:AccessToken`, `X:ClientId`, `X:ClientSecret`, `AI:ApiKey`, `ConnectionStrings:SocialAI`의 용도와 중앙 백업 원칙은 [Secret 관리 기준](SECRETS.md)의 표를 따른다. 새 값이나 회전한 값은 먼저 Bitwarden 항목에 반영하고, 필요한 runtime에만 전달한다.
