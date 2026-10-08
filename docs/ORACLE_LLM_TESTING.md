# Oracle LLM testing and QA

Run tests from the repository root, then validate the Worker and gateway separately:

```sh
cd cloudflare
npm run check
npm test
npx wrangler deploy --dry-run
cd ../oracle-llm
npm run check
npm test
docker compose config --quiet
```

These checks do not call OCI, Threads, or a real model. Compose validation reads the local `.env` if present; do not capture or share its expanded configuration because it contains secrets.

## Coverage

| Area | Automated check | Live check required |
| --- | --- | --- |
| Provider | HTTPS validation, model ID, bearer header, timeout, failure classification, fallback | Cloudflare Worker calls the deployed HTTPS endpoint |
| D1 | Additive migration, legacy provider reset, endpoint cleanup, preserved `ai_usage` records | Apply migrations remotely and inspect counts/settings without exporting secrets |
| Gateway | Auth, model mapping, input/output limits, one-request concurrency, thinking suppression, safe errors | Run both models on the ARM64 VM |
| Runtime | Docker Compose syntax and model tags | Ollama health, memory use, Gemma and Qwen inference |
| Dashboard | Model selector, endpoint settings, key status, fallback notice | Save settings and run model connection test |
| Threads | Existing command and publishing tests | Register a candidate only; never publish a QA post |

Do not mark deployment or E2E complete until the VM is live, both models return real inference, the Worker uses the verified HTTPS endpoint, and a generated result can be saved as a D1 candidate. Mock responses and local tests do not establish those conditions.

## Manual live test

1. Confirm the OCI shape, storage, and public IP all remain within the $0 Always Free offer.
2. Confirm gateway `/ready` lists both model IDs, then run an authenticated inference with each model through the proxy.
3. Test a missing API key, wrong key, unknown model, 64 KiB overflow, 513-token request, and a second concurrent inference. The gateway should reject each safely.
4. Select each model in the Dashboard, test the connection, and save one Korean candidate without scheduling or publishing it.
5. Confirm provider and duration appear in AI usage history; confirm no prompt content, token, or credential is written to access logs.
6. Confirm the certificate renewal timer is active and the API remains HTTPS-valid after Nginx reload.
