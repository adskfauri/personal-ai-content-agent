# SocialAI Cloudflare Management V2

## What changed

- Dashboard has Home, Content Registration, Candidate Review, Reservations and History views.
- Owner can paste long ChatGPT/Codex notes, select Markdown/TXT files (including multiple files), save an inbox item, ask Workers AI to create/summarize/split posts, or save a short post unchanged. In the default auto mode, safe Inbox content is processed before fallback sources; disabling auto mode restores manual candidate approval.
- Candidate list supports status/date filtering, a 3-line preview, editing, AI rewriting, ordered 2–4 candidate merge, multi-select actions, approval cancellation, soft deletion/restoration and editing history.
- Approval defaults to the next free 18:00/19:00/20:00/21:00 KST slot. Owner can instead choose a custom future date/time in KST and reschedule/cancel an existing reservation.
- Default quota: at most four posts per KST day. Cron checks reservations once per minute; Cloudflare scheduling delays are possible. LIVE dispatch publishes at most one post per tick.
- GitHub events are collected every 30 minutes for the configured `GITHUB_USERNAME` (`adskfauri` by default). A configured `GITHUB_TOKEN` uses the authenticated events endpoint; otherwise only public events are available. Trivial README/typo/version-only activity is filtered and repository names are not sent to AI.
- Gap Filler order is new manual Inbox, other unused Inbox, meaningful GitHub activity, official-source Web Search (only when `BRAVE_SEARCH_API_KEY` is configured), then a high-performing older post rewritten from a new angle. If none passes validation, the run rests without a notification.
- Automatic candidates need a passing score, duplicate check, privacy scan and supported length. Safe and Check candidates may be scheduled without a response; Block candidates stay Pending and trigger a security notice. The 30-minute Push includes Publish and Skip actions when the browser supports them.
- A one-tap daily STOP prevents scheduled publishing and further autopilot work for the current KST day. `PUBLISH_MODE=DRY_RUN` remains non-publishing; enabling LIVE is still a separate deployment decision.
- Instant publishing exists in LIVE mode only and requires an explicit final confirmation, the daily quota, a durable D1 publish lock and a safe candidate. It is not available in DRY_RUN.
- DRY_RUN records only a simulation event and **never** invokes Threads or moves a candidate to `Published`.
- Threads insights are collected once per day where the account token has `threads_manage_insights` access and the requested metric is available. Unsupported metrics are stored as unavailable rather than estimated. User edits are retained as sanitized few-shot style examples for later drafts.
- LIVE publishing captures safe error categories; uncertain results retain a durable lock to prevent automatic double-posts. Known validation/auth failures can be manually re-approved after remediation.
- Event notification feed is stored in D1 even when optional Push/Telegram is unavailable. Existing Web Push and Telegram secrets remain server-only.
- Collector now scans the previous 30 days by default; `SOCIALAI_RECENT_DAYS=0` enables an intentional full backfill.

## Important deployment order (do not skip)

1. Push the reviewed code to a **feature branch**, not `main`; pushing to `main` may trigger CI deployment.
2. Confirm the existing live mode through `/api/config` and do **not** turn on LIVE for validation.
3. Back up remote D1 before any migration:
   ```powershell
   cd C:\GitWork\personal-ai-content-agent\cloudflare
   New-Item -ItemType Directory -Force C:\GitWork\SocialAI-Backups
   npx wrangler d1 export DB --remote --output="C:\GitWork\SocialAI-Backups\before-v2.sql"
   ```
   If this command fails, stop. Never apply the migration without a usable backup.
4. Apply additive migrations **before** deploying Worker code that references their new columns:
   ```powershell
   npm ci
   npm run check
   npm test
   npm run db:local
   # After a successful local test and verified backup:
   npm run db:remote
   ```
5. Check migration result: `npx wrangler d1 execute DB --remote --command="PRAGMA table_info(candidates);"` (verify `autopilot_generated` and the additive columns exist).
6. Deploy only after explicit approval and when you have verified what `PUBLISH_MODE` currently is:
   ```powershell
   npm run deploy
   ```
7. Smoke-test manual inbox registration, AI generation, approval/reschedule/cancel/delete/restore, history notifications, and DRY_RUN with a **test** candidate. Check that DRY_RUN does not create actual Threads posts and does not change candidate status to `Published`.
8. Require separate approval before enabling LIVE; approve only text you have reviewed. Do not flip mode until legacy `Approved` reservations are reviewed because one-minute cron will process overdue reservations in LIVE mode.

## Data and security

- Migration is additive: `activities.deleted_at_utc`, `candidates.deleted_at_utc`, the `content_versions` table and indexes. Existing rows remain intact. `Deleted` is a **virtual UI filter**, not a physical `candidates.status` value.
- Legacy candidates marked `Published` with `last_publish_result='DRY_RUN'` are preserved, explicitly labeled as historical simulations, and excluded from actual-published counters. They are **not** automatically reposted.
- Only the administrator API key belongs in the PWA; Threads/collector/Telegram secrets stay in Cloudflare Secrets.
- `ADMIN_KEY`, `COLLECTOR_KEY`, `THREADS_ACCESS_TOKEN`, `TELEGRAM_BOT_TOKEN`, and `VAPID_PRIVATE_KEY` must never be committed. Existing values must not be printed into troubleshooting logs.
- Automated AI sanitization cannot identify every company/customer name automatically. Add those terms once under Settings → Advanced Automation → hidden names; private terms are applied to Inbox, GitHub, Web Search and generated drafts.
- A denied/ambiguous Threads result might have posted successfully. Do not manually bypass the publish lock until the external Threads account has been checked.
- Do not delete or reset D1 to apply a migration. Rollback of an additive schema should usually be **application rollback** using a reviewed old Worker version, not destructive SQL.

## What is not yet complete

- **No actual Threads live publish was executed in this code review.** Real deployment, secrets, push notification device delivery, and the operational D1 were not accessed.
- First-party ChatGPT account auto-import remains unavailable. ChatGPT notes can be added through the Inbox; Codex still needs its local collector. GitHub events are limited by GitHub’s events API history and token permissions.
- Web Search remains inactive until `BRAVE_SEARCH_API_KEY` is stored in Bitwarden and registered as a Cloudflare Worker Secret. Brave API plan/usage is external to Cloudflare.
- No production migration, deployment, live Threads post, mobile Push delivery or insights permission was exercised in this implementation turn.
- Windows logon task automation, partial JSONL line recovery, PWA Web Share Target and undo/history per AI split result remain follow-up tasks.
- UI is static-code-reviewed; no Android/iOS device test has been performed.
- A few older Published DRY_RUN records need manual review if their approval is to be restored.

## Offline workstation collector

`SOCIALAI_API_URL` must point to your Worker origin; `SOCIALAI_COLLECTOR_KEY` must match the **collector** Cloudflare Secret; set `SOCIALAI_COLLECTOR_MODE=UPLOAD` only when you want to actually sync.
A local collector only accesses files on the PC that runs it. When the PC is off, it cannot upload new Codex logs; the cloud PWA, D1 and scheduled publishing remain independent once synchronized.
