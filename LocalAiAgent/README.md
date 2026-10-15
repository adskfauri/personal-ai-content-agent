# SocialAI Local AI Agent

This is an opt-in .NET 10 process that polls the existing SocialAI Worker over HTTPS and calls Ollama only on the same machine through `http://127.0.0.1:11434`. It has no remote shell, file access, Ollama model pull/delete API, or automatic startup registration.

## Approval boundary

The current machine is company-owned. Do not run the Agent against the personal SocialAI service, send company content, update Ollama, pull models, or register a startup task until the organization explicitly approves those actions. Source/build/mock validation does not require starting Ollama or making network requests.

The initial Local AI feature flag is off. Cloudflare Fallback is independently opt-in and uses the existing Workers AI quota controls; it does not redirect to a paid provider.

## After approval and Worker deployment

1. Provision the matching `LOCAL_AI_AGENT_KEY` as a Cloudflare Worker Secret through the approved deployment process. The key is not a D1 setting and must not be pasted into the PWA or committed.
2. In a terminal for the approved Windows user, enter the same key into Windows Credential Manager. Input is hidden:

   ```powershell
   dotnet run --project LocalAiAgent -- --save-key
   ```

3. Set the Worker URL and explicitly opt in for this process. Leave Ollama on its default loopback listener:

   ```powershell
   $env:SOCIALAI_API_URL = 'https://<approved-worker-host>/'
   $env:SOCIALAI_LOCAL_AI_ENABLED = 'true'
   dotnet run --project LocalAiAgent
   ```

   `SOCIALAI_OLLAMA_URL` defaults to `http://127.0.0.1:11434`; remote hosts, non-loopback addresses, other ports, and HTTP Worker URLs are rejected. The Agent exits without polling when its explicit enable flag is not `true`.

4. In SocialAI Settings, enable Local AI, select an installed generation model and choose whether Growth Studio may use it. The dashboard reports Agent heartbeat separately from Ollama readiness.
5. Only after organizational approval, install the two requested models manually in Ollama and refresh the model list:

   ```powershell
   ollama pull qwen3.5:35b-a3b
   ollama pull gemma4:31b
   ollama list
   ```

Model pulls and inference are intentionally not part of the Agent API. Verify the actual Ollama version/tag compatibility and disk/memory impact before downloading. Only one inference job is leased across the queue at a time.

## Local validation

```powershell
dotnet test SocialAI.LocalAiAgent.Tests\SocialAI.LocalAiAgent.Tests.csproj --nologo
```

The tests use a mock HTTP handler and do not contact Ollama or the Worker. Cloudflare Worker and D1 mock integration tests are under `cloudflare/test`.
