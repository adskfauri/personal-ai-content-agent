# Project Command Adapter

When the user asks in natural language to register, draft, schedule, publish, split, merge, rewrite, skip, cancel, pause, resume, or inspect Threads content, use the shared `POST /api/commands` contract in `docs/COMMANDS.md`. Do not implement a separate Codex-only publishing flow or call individual queue endpoints for these requests.

Use `scripts/command-api.mjs` as the Codex adapter. Build the structured request from the user's intent and provide the relevant conversation text, task summary, or a carefully reviewed source excerpt in stdin JSON. Include Git diff, commit, issue, or PR material only when it is relevant and requested. Never read or include `.dev.vars`, `.env*`, tokens, credential files, or raw environment output as source material.

For exact schedule times, send an ISO 8601 timestamp with an explicit timezone offset. Use `Asia/Seoul` and `+09:00` when the user states Korean local time. For candidate references such as “1번과 3번”, first get the schedule or candidate list and pass the resolved candidate IDs. If the target is ambiguous, ask only for the missing choice.

Only use `PUBLISH_NOW` when the user clearly asks for immediate publication. A normal request to register or schedule content must not be converted to immediate publication. The API's safety checks and emergency stop apply to every adapter.

The adapter reads `PERSONAL_API_KEY` from the process environment or ignored `cloudflare/.dev.vars`. It must never print, embed, or send that key anywhere except the `X-SocialAI-Key` request header. If the key or API endpoint is unavailable, explain which configuration is missing without asking the user to paste a secret into chat.
