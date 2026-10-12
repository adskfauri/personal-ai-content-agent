# SocialAI Cloud Run model runtime

This folder builds a model-only public container for one CPU inference service. It contains the llama.cpp runtime, a small bounded HTTP gateway, the selected public GGUF checkpoint, and its license/card files. It does not include the SocialAI repository, prompts, D1 data, OAuth credentials, or API keys.

## Models and pinned artifacts

| Model alias | Upstream checkpoint | File | Size | SHA-256 |
|---|---|---|---:|---|
| `gemma-4-e2b` | `google/gemma-4-E2B-it-qat-q4_0-gguf` at `675cff42a74c774d6cb76f76d8eacb49b48c9b93` | `gemma-4-E2B_q4_0-it.gguf` | 3,349,516,256 bytes | `eae988df5c8a775f9497d61b44081f10595cb321a6f4b205d95a3a5a660b42cd` |
| `qwen3-4b` | `Qwen/Qwen3-4B-GGUF` at `bc640142c66e1fdd12af0bd68f40445458f3869b` | `Qwen3-4B-Q4_K_M.gguf` | 2,497,280,256 bytes | `9375c1fd02b321abc3f51b69ff7fcdd187af17f0d694c5b05000b54664292e17` |

Both repositories currently identify the weights as Apache-2.0. The image build stores the upstream model card and license alongside the weights. Gemma is text-only here, so its additional multimodal projector is deliberately omitted.

The llama.cpp server base is pinned to the GHCR manifest digest `sha256:8a0a31d0b342f96b2c5453eedadbb0544d6d426bd43c9ea6f62b2bd2489be676` (the `server-b5350` build when recorded). The build targets Linux/amd64, which Cloud Run supports.

## Local build and inference QA

Requirements: Docker Engine with Linux containers, network access, and enough local disk for the base layers and one 2.5–3.4 GB model. The scripts do not fetch weights until an explicit build.

```powershell
.\Build-ModelImage.ps1 -Model qwen3-4b
.\Test-LocalModelImage.ps1 -Model qwen3-4b -Image ghcr.io/adskfauri/socialai-qwen:bc64014
```

Repeat with `gemma-4-e2b` and its generated image tag. The local QA script caps its test container at 2 vCPU/8 GiB, waits for `/ready`, makes three synthetic Korean writing requests, prints warm end-to-end latency/token counts/text, checks non-empty results and the 800-character guard, then removes only the uniquely named test container. It does not write Candidates or publish Threads content.

The default build is local-only. A public upload requires both explicit switches:

```powershell
.\Build-ModelImage.ps1 -Model qwen3-4b -Tag bc64014 -PushToGhcr -ConfirmPublicModelPublication
```

That operation publicly distributes model weights; review upstream licensing and image contents before running it. Docker/Go/model builds can use several GB of local disk and network bandwidth.

## Cloud Run deployment

The deploy script is intentionally gated twice. It requires `-AllowBillableDeployment`, confirms an interactive gcloud login, checks that billing is already enabled and the Cloud Run API is already enabled, and asks for the exact confirmation string. It never links/reactivates billing or enables APIs. It deploys one service per invocation in Osaka (`asia-northeast2`), private IAM-only, 2 vCPU, 8 GiB, min 0/max 1, concurrency 1, request-based CPU throttling, no startup CPU boost, a 240-second timeout and `/ready` startup probe. It binds `roles/run.invoker` only to the supplied SocialAI caller service account.

```powershell
.\Deploy-CloudRunService.ps1 `
  -ProjectId test-164007 `
  -Model qwen3-4b `
  -Image ghcr.io/adskfauri/socialai-qwen:bc64014 `
  -InvokerServiceAccount socialai-worker-invoker@test-164007.iam.gserviceaccount.com `
  -AllowBillableDeployment
```

Do not run until the current billing account/project state and cost approval are confirmed. A successful deployment creates a billable Cloud Run service even with min instances 0. The separate service-account key must be delivered to the Cloudflare Worker as `GOOGLE_SERVICE_ACCOUNT_JSON`; never put it in D1, this image, Git, or chat. The key should belong to a dedicated service account with only `roles/run.invoker` on these two services and should be rotated/revoked if exposed.

## Gateway contract

- `GET /health`: process liveness only.
- `GET /ready`: 200 only after llama.cpp `/health` is ready.
- `GET /models` and `/v1/models`: the configured alias only.
- `POST /v1/chat/completions`: non-streaming OpenAI-compatible chat; exact model alias required; maximum request body 256 KiB, prompt 200 KiB, 32 messages and 800 output tokens.
- llama.cpp is bound to `127.0.0.1:8081`, not the Cloud Run ingress. Cloud Run IAM authenticates callers before requests reach the container; the public image itself contains no credential.
- Logs omit llama.cpp stdout/stderr to avoid retaining prompts/completions in Cloud Logging.

`go test ./...` tests the gateway contract without Docker. `Test-LocalModelImage.ps1` is the model execution test, not a Cloud Run integration test.
