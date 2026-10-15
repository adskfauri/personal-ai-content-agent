# SocialAI Local AI Agent

This is an opt-in .NET 10 process that polls the existing SocialAI Worker over HTTPS and calls Ollama only on the same machine through `http://127.0.0.1:11434`. It has no remote shell, file access, Ollama model pull/delete API, or automatic startup registration.

## Approval boundary

The current machine is company-owned. Do not run the Agent against the personal SocialAI service, send company content, update Ollama, pull models, or register a startup task until the organization explicitly approves those actions. Source/build/mock validation does not require starting Ollama or making network requests.

The initial Local AI feature flag is off. Cloudflare Fallback is independently opt-in and uses the existing Workers AI quota controls; it does not redirect to a paid provider. The Agent persists an opaque per-user ID under the OS application-data directory so restarts retain the same inventory and queue identity; `SOCIALAI_LOCAL_AI_AGENT_ID` can deliberately replace it. No Agent startup registration, local firewall change, or Ollama model management endpoint is installed by this project.

## After approval and Worker deployment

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
