# ADR 0001: Container Apps Consumption과 Azure Table Storage

상태: Accepted

## 결정

API/PWA는 Azure Container Apps Consumption의 scale-to-zero 앱으로, 큐레이션과 게시 실행은 scheduled Container Apps Jobs로 운용한다. 상태 저장은 Azure Table Storage를 사용한다.

## 이유

- PC가 꺼져도 예약·승인·게시 상태가 유지된다.
- 항상 켜진 VM이나 AKS가 필요 없다.
- 기존 .NET 코드와 동일 이미지를 API와 Job에 재사용한다.
- 개인용 저용량 데이터에는 SQL 서버보다 비용과 운영 부담이 작다.

## 결과

- 관계형 join 대신 명시적 partition/row key와 JSON field를 사용한다.
- API cold start가 있을 수 있다.
- Log Analytics는 초기 구성에서 제외하며 장애 시 Azure Job 실행 이력과 구조화 stdout을 사용한다.
