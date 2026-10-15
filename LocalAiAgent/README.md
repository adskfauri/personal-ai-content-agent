# SocialAI Local AI Agent

This is an opt-in .NET 10 process that polls the existing SocialAI Worker over HTTPS and calls Ollama only on the same machine through `http://127.0.0.1:11434`. It has no remote shell, file access, Ollama model pull/delete API, or automatic startup registration.

## Approval boundary

The current machine is company-owned. On 2026-10-15, the user explicitly confirmed that the organization approved operating a personal AI development environment on this PC, including the Local AI Agent communicating with the personal SocialAI Worker to exchange the installed-model inventory and AI test results. The user also confirmed authority to attest to that approval. Based on this user-provided confirmation, the Local AI Agent may be run for that stated scope.

This approval does not authorize sending company content, changing company-managed settings, installing/pulling/deleting Ollama models, registering automatic startup, or publishing to Threads. Keep Worker authentication in Windows Credential Manager and Cloudflare Worker Secrets; keep Ollama bound to loopback. Do not expose prompts or API keys in logs or reports. Actual Threads publishing remains explicitly out of scope.

## Current verification (2026-10-15)

- The Worker endpoint and Agent authentication were already configured before this verification; those setup steps were not repeated.
- The Agent is running in the foreground for this session, reports ONLINE, and has synchronized all 9 installed Ollama models. No automatic startup was registered.
- A Dashboard test completed with `gemma4:31b`; D1 recorded provider `LOCAL_AI_AGENT`, success, and the model test result. No Threads API call was made.
- A Growth Studio request completed local inference with `qwen3.5:35b-a3b` (the current `QUALITY` mode's task/model selection) and produced three draft suggestions. A completed-idempotent-job handling fix was deployed as Worker version `799a47d2-fc24-449a-a377-76cfad72bb3c`; all three suggestions then appeared in the dashboard and were saved as Growth recommendations. They were not turned into SocialAI candidates.
- Cloudflare verification passed: 113 Worker tests and TypeScript check. Local Agent verification passed: 11 tests. Gemma 4 31B returned a Dashboard test result; Growth Studio used Qwen 3.5 35B-A3B because `QUALITY` mode selects the task/model tier rather than forcing the manually selected Dashboard test model.
- Do not treat a Growth suggestion or Dashboard test as a published post. No actual Threads publishing was performed.

The initial Local AI feature flag is off. Cloudflare Fallback is independently opt-in and uses the existing Workers AI quota controls; it does not redirect to a paid provider. The Agent persists an opaque per-user ID under the OS application-data directory so restarts retain the same inventory and queue identity; `SOCIALAI_LOCAL_AI_AGENT_ID` can deliberately replace it. No Agent startup registration, local firewall change, or Ollama model management endpoint is installed by this project.

## Initial setup reference (already completed for the current installation)

The following steps describe first-time setup for another authorized installation. The current installation already has its Worker authentication configured and was started as described below.

1. Provision the matching `LOCAL_AI_AGENT_KEY` as a Cloudflare Worker Secret through the approved deployment process. The key is not a D1 setting and must not be pasted into the PWA or committed.
2. In a terminal for the approved Windows user, enter the same key into Windows Credential Manager. Input is hidden:

   ```powershell
   dotnet run --project LocalAiAgent -- --save-key
   ```

To rotate/revoke a key, replace the Worker Secret through the approved Cloudflare process and then run `--save-key` again on each authorized Agent. The previous key stops authenticating as soon as the Worker Secret is replaced; the Agent key is never placed in D1 or returned by the dashboard.

3. Set the Worker URL and explicitly opt in for this process. Leave Ollama on its default loopback listener:

   ```powershell
   $env:SOCIALAI_API_URL = 'https://<approved-worker-host>/'
   $env:SOCIALAI_LOCAL_AI_ENABLED = 'true'
   dotnet run --project LocalAiAgent
   ```

   `SOCIALAI_OLLAMA_URL` defaults to `http://127.0.0.1:11434`; remote hosts, non-loopback addresses, other ports, and HTTP Worker URLs are rejected. The Agent exits without polling when its explicit enable flag is not `true`.

4. In SocialAI Settings, enable Local AI, select an installed generation model and choose whether Growth Studio may use it. The dashboard reports Agent heartbeat separately from Ollama readiness.
5. Refresh the model inventory and choose an installed generation model. If multiple Agents are registered, choose the default Agent in Settings; its inventory is kept separate and only that Agent can claim new work. Switching it does not start an Agent or change auto-start settings. The local Ollama list previously shared for this PC contained:

   - `gemma4:31b`
   - `qwen3.5:35b-a3b`
   - `qwen3.5:27b`
   - `gpt-oss:20b`
   - `gemma4:26b`
   - `qwen3-coder:30b`
   - `llama3.1:8b`
   - `qwen2.5-coder:1.5b-base`
   - `nomic-embed-text:latest` (embedding only; not a generation model)

The inventory above is based on the `ollama list` output shared by the user; this does not prove that every model can load within available RAM or perform well. The dashboard labels the two additional model families as unbenchmarked and leaves them out of automatic selection until enabled. Model pulls/deletes and inference are intentionally not part of the Agent API. Only one inference job is leased across the queue at a time. Polling defaults to 30 seconds and is configurable from 30 to 60 seconds. HTTP redirects are disabled for both Worker and Ollama calls so credentials or prompts are not forwarded to a redirect target.

## Local validation

```powershell
dotnet test SocialAI.LocalAiAgent.Tests\SocialAI.LocalAiAgent.Tests.csproj --nologo
```

The tests use a mock HTTP handler and do not contact Ollama or the Worker. Cloudflare Worker and D1 mock integration tests are under `cloudflare/test`.
