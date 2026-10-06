# SocialAI Cloudflare Management V2

## What changed

- Dashboard has Home, Content Registration, Candidate Review, Reservations and History views.
- Owner can paste long ChatGPT/Codex notes, select Markdown/TXT files (including multiple files), save an inbox item, ask Workers AI to create/summarize/split posts, or save a short post unchanged. Manual upload still requires approving the resulting candidate.
- Candidate list supports status/date filtering, a 3-line preview, editing, AI rewriting, ordered 2–4 candidate merge, multi-select actions, approval cancellation, soft deletion/restoration and editing history.
- Approval defaults to the next free 18:00/19:00/20:00/21:00 KST slot. Owner can instead choose a custom future date/time in KST and reschedule/cancel an existing reservation.
- Default quota: at most four posts per KST day. Cron checks reservations once per minute; Cloudflare scheduling delays are possible. LIVE dispatch publishes at most one post per tick.
- Public GitHub activity is collected through the public Events API for the configured `GITHUB_USERNAME` (`adskfauri` by default), at 17:25 KST. API rate limits or unavailable events may prevent complete collection; manual review is always required.
- Instant publishing exists in LIVE mode only and requires an explicit final confirmation, the daily quota, a durable D1 publish lock and a safe candidate. It is not available in DRY_RUN.
- DRY_RUN records only a simulation event and **never** invokes Threads or moves a candidate to `Published`.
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
4. Apply migration `0002_management.sql` **before** deploying Worker code that references its new columns:
   ```powershell
   npm ci
   npm run check
   npm test
   npx wrangler d1 migrations apply DB --local
   # After a successful local test and verified backup:
   npx wrangler d1 migrations apply DB --remote
   ```
5. Check migration result: `npx wrangler d1 execute DB --remote --command="PRAGMA table_info(candidates);"` (verify `deleted_at_utc` exists).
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
- Automated AI sanitization does not guarantee perfect detection of proprietary content: read final text before approval.
- A denied/ambiguous Threads result might have posted successfully. Do not manually bypass the publish lock until the external Threads account has been checked.
- Do not delete or reset D1 to apply a migration. Rollback of an additive schema should usually be **application rollback** using a reviewed old Worker version, not destructive SQL.

## What is not yet complete

- **No actual Threads live publish was executed in this code review.** Real deployment, secrets, push notification device delivery, and the operational D1 were not accessed.
- First-party ChatGPT account auto-import was not implemented in this patch. ChatGPT notes should be added via the new manual input form; Codex still needs a configured/running local collector to transmit session logs. Public GitHub event import does not cover private repositories and cannot guarantee full historical coverage.
- Windows logon task automation, partial JSONL line recovery, PWA Web Share Target and undo/history per AI split result remain follow-up tasks.
- UI is static-code-reviewed; no Android/iOS device test has been performed.
- A few older Published DRY_RUN records need manual review if their approval is to be restored.

## Offline workstation collector

`SOCIALAI_API_URL` must point to your Worker origin; `SOCIALAI_COLLECTOR_KEY` must match the **collector** Cloudflare Secret; set `SOCIALAI_COLLECTOR_MODE=UPLOAD` only when you want to actually sync.
A local collector only accesses files on the PC that runs it. When the PC is off, it cannot upload new Codex logs; the cloud PWA, D1 and scheduled publishing remain independent once synchronized.
