# 비용 최소화 기준

## 선택한 구성

- Azure Container Apps Consumption: API는 `minReplicas=0`, `maxReplicas=1`
- Azure Container Apps scheduled Jobs: 큐레이션 1회, 게시 확인 4회
- Azure Storage Standard LRS: Table 중심의 소량 메타데이터
- GHCR: 비공개 GitHub 저장소의 컨테이너 패키지
- Log Analytics workspace 미생성: 초기 고정 로그 비용을 피하고 Container Apps 실행 이력/상태 중심으로 운영

Container Apps Consumption은 scale-to-zero를 지원하고 0 replica일 때 compute 사용료가 없다. 월별 무료 부여량은 Azure 구독 단위로 공유되며, 현재 공식 문서 기준 180,000 vCPU-seconds, 360,000 GiB-seconds, 2백만 요청이다. Jobs는 실행 중 할당된 리소스에 대해서만 과금된다.

- [Container Apps billing](https://learn.microsoft.com/en-us/azure/container-apps/billing)
- [Container Apps scaling](https://learn.microsoft.com/en-us/azure/container-apps/scale-app)

## 비용이 생길 수 있는 지점

- 무료 부여량을 이미 다른 Container Apps에서 사용한 경우
- Storage transaction/capacity 및 outbound network
- OpenAI API 사용량
- Container App의 잦은 cold start 호출 또는 비정상 반복 Job
- 향후 Log Analytics, ACR, Application Insights를 추가하는 경우

무료를 보장할 수는 없다. Azure Portal에서 resource group 태그, 월 예산, 50/80/100% 알림을 설정하고 매월 Cost Analysis를 확인한다. AI 호출 횟수와 token 수는 `AiUsage` 테이블에 기록한다. 첫 운영은 모델 미설정의 evidence-only fallback 또는 저비용 모델로 시작한다.

## 비용 가드레일

- API 최대 replica 1
- 큐레이션 최대 4건/일
- 이미지 SHA 고정 배포
- 기본 `DRY_RUN`
- Azure SQL, AKS, always-on VM, 유료 ACR 미사용
- 외부 알림은 Web Push 우선, Telegram은 실패 fallback
