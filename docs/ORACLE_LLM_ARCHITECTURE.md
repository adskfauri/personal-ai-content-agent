# Oracle Self-hosted LLM architecture

SocialAI keeps Google OAuth, Cloudflare Worker, D1, Threads, prompts, scheduling, and candidate moderation. The retired Google Cloud Run provider is removed. The existing Cloudflare Workers AI provider remains available as an optional fallback.

```mermaid
flowchart LR
  UI[SocialAI Dashboard] --> W[Cloudflare Worker]
  W --> D[(D1 settings and usage history)]
  W -->|HTTPS + bearer secret| N[Nginx TLS reverse proxy]
  N --> G[Authenticated Node gateway]
  G -->|Internal Docker network only| O[Ollama]
  O --> M1[Gemma 4 E2B QAT]
  O --> M2[Qwen3 4B]
  W -. optional fallback .-> CF[Cloudflare Workers AI]
```

The gateway maps the stable Dashboard model IDs `GEMMA_4_E2B` and `QWEN3_4B` to the pinned Ollama tags. It accepts only authenticated, non-streaming chat requests, limits input to 64 KiB, output to 512 tokens, context to 4,096 tokens, and concurrent inference to one request. It forwards Qwen3 with thinking disabled and removes explicit `<think>` blocks from all output. Ollama is not published on a host port.

The deployment target is one Ubuntu ARM64 OCI Ampere A1 VM, at most 2 OCPUs and 12 GB RAM, in the tenancy home region. Docker limits Ollama to one loaded model and two CPUs. The two model files persist on the boot volume; only one model is kept in memory at a time. CPU inference will be slow compared with a GPU service.

For a fixed address without buying a domain, the deployment can use an OCI public IPv4 only when the OCI Console confirms that address is free for this tenancy. Let's Encrypt IP-address certificates are short-lived (160 hours) and require automated renewal. Nginx serves the HTTP validation path and HTTPS API. If the Console does not show $0 for the address, do not create it; a Cloudflare Named Tunnel is the alternative only if an existing DNS zone is available in Cloudflare. A temporary Quick Tunnel is not a production endpoint.

`cloudflare/migrations/0011_oracle_self_hosted_cleanup.sql` restores Workers AI as the provider only for databases that still select the retired Cloud Run provider, removes its endpoint settings, and preserves all `ai_usage` rows. Google OAuth credentials and behavior are unrelated and remain intact.

## Secret flow

`SELF_HOSTED_AI_API_KEY` is the shared gateway credential. Its canonical copy belongs in the Bitwarden `personal-ai-content-agent` item. Runtime copies go only in `oracle-llm/.env` on the VM and the Cloudflare Worker Secret. Local Cloudflare development uses ignored `cloudflare/.dev.vars`. Neither the dashboard nor D1 receives the key.

The optional Workers AI fallback consumes the Cloudflare Workers AI free allowance and stops with a provider error if the account quota is exhausted. It is not part of the Oracle VM or Oracle cost allowance.
