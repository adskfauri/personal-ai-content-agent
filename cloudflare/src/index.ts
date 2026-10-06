import { buildPushPayload, type PushSubscription } from "@block65/webcrypto-web-push";
import {
  canTransition,
  isPublishEligible,
  json,
  resolveKstSlotUtc,
  sanitize,
  sha256,
  type Candidate,
  type CandidateStatus,
  type GenerationType,
  type RiskLevel,
} from "./core";

interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

interface Env {
  DB: D1Database;
  AI: AiBinding;
  ASSETS: Fetcher;
  ADMIN_KEY: string;
  COLLECTOR_KEY: string;
  THREADS_ACCESS_TOKEN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  PUBLISH_MODE?: string;
  AI_MODEL: string;
  GITHUB_USERNAME?: string;
}

interface ActivityRequest {
  id?: string;
  sourceType: string;
  sourceId: string;
  createdAtUtc: string;
  title: string;
  content: string;
  category: string;
  correlationId?: string;
}

interface CandidateRow {
  id: string;
  topic: string;
  content: string;
  scheduled_at_utc: string;
  status: CandidateStatus;
  risk: RiskLevel;
  content_score: number;
  privacy_score: number;
  source_activity_ids: string;
  generation_type: GenerationType;
  parent_candidate_ids: string;
  created_at_utc: string;
  updated_at_utc: string;
  prompt_option: string | null;
  last_publish_result: string | null;
  correlation_id: string | null;
  deleted_at_utc?: string | null;
  source_types?: string | null;
}

interface ActivityRow {
  id: string;
  title: string;
  content: string;
  category: string;
  correlation_id: string | null;
}

interface InboxRequest {
  title?: string;
  content?: string;
  source?: string;
  category?: string;
  action?: "save" | "generate" | "summarize" | "split" | "direct";
  style?: string;
}

const MAX_INPUT_LENGTH = 30000;

const POST_SLOTS = ["18:00", "19:00", "20:00", "21:00"];
const MAX_DAILY_POSTS = 4;
const MAX_AI_CALLS_PER_DAY = 12;

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/health") return json({ status: "healthy", platform: "cloudflare" });
      if (url.pathname === "/api/config" && request.method === "GET") {
        return json({ pushPublicKey: env.VAPID_PUBLIC_KEY ?? "", publishMode: publishMode(env) });
      }

      if (url.pathname.startsWith("/api/")) {
        const isCollectorRoute = url.pathname === "/api/activities";
        if (!(await authorize(request, env, isCollectorRoute))) return json({ error: "unauthorized" }, 401);
        return await handleApi(request, env, context, url);
      }

      return withAssetSecurity(await env.ASSETS.fetch(request));
    } catch (error) {
      console.error("Request failed", safeError(error));
      return json({ error: "internal_error" }, 500);
    }
  },

  async scheduled(controller: ScheduledController, env: Env, context: ExecutionContext): Promise<void> {
    const job = controller.cron === "25 8 * * *" ? "github" : controller.cron === "30 8 * * *" ? "curate" : "publish";
    try {
      const count = job === "github" ? await syncGitHubPublic(env) : job === "curate" ? await curate(env, context) : await publishDue(env, context);
      // Write only meaningful results to avoid spending the free D1 write allowance every minute.
      if (count > 0 || job === "curate" || new Date().getUTCMinutes() === 0) await recordEvent(env, "JOB_SUCCESS", { job, count });
    } catch (error) {
      await recordEvent(env, "JOB_FAILED", { job, error: safeError(error) });
      context.waitUntil(notify(env, `job-${job}-${kstDate(new Date())}`, "자동 작업 실패", `${job}: ${safeError(error)}`, "/#home"));
      throw error;
    }
  },
} satisfies ExportedHandler<Env>;

async function handleApi(
  request: Request,
  env: Env,
  context: ExecutionContext,
  url: URL,
): Promise<Response> {
  if (url.pathname === "/api/activities" && request.method === "POST") return addActivity(request, env);
  if (url.pathname === "/api/inbox" && request.method === "GET") return listInbox(env);
  if (url.pathname === "/api/inbox" && request.method === "POST") return saveInbox(request, env);
  if (url.pathname === "/api/notifications" && request.method === "GET") return listNotifications(env);
  if (url.pathname === "/api/operations" && request.method === "GET") return operations(env);
  const inboxAction = url.pathname.match(/^\/api\/inbox\/([^/]+)\/(generate|delete)$/);
  if (inboxAction && request.method === "POST") {
    return inboxAction[2] === "generate"
      ? generateFromInbox(decodeURIComponent(inboxAction[1] ?? ""), request, env)
      : deleteInbox(decodeURIComponent(inboxAction[1] ?? ""), env);
  }
  if (url.pathname === "/api/candidates" && request.method === "GET") return listCandidates(url, env);
  if (url.pathname === "/api/summary" && request.method === "GET") return summary(env);
  if (url.pathname === "/api/candidates/merge-preview" && request.method === "POST") return mergePreview(request, env);
  if (url.pathname === "/api/candidates/merge" && request.method === "POST") return saveMerge(request, env);
  if (url.pathname === "/api/push/subscribe" && request.method === "POST") return savePushSubscription(request, env);
  if (url.pathname === "/api/jobs/curate" && request.method === "POST") {
    return json({ created: await curate(env, context) });
  }
  if (url.pathname === "/api/jobs/publish" && request.method === "POST") {
    return json({ published: await publishDue(env, context) });
  }

  if (url.pathname === "/api/jobs/github" && request.method === "POST") {
    return json({ imported: await syncGitHubPublic(env) });
  }

  const action = url.pathname.match(/^\/api\/candidates\/([^/]+)\/(approve|reject|reopen|cancel|delete|restore|reschedule|rewrite-preview)$/);
  if (action && request.method === "POST") {
    const id = decodeURIComponent(action[1] ?? "");
    if (action[2] === "rewrite-preview") return rewritePreview(id, request, env);
    if (action[2] === "approve") return approveCandidate(id, request, env);
    if (action[2] === "reschedule") return rescheduleCandidate(id, request, env);
    if (action[2] === "delete") return deleteCandidate(id, env);
    if (action[2] === "restore") return restoreCandidate(id, env);
    if (action[2] === "cancel" || action[2] === "reopen") return transition(id, "Pending", env);
    return transition(id, "Rejected", env);
  }

  const nowPublish = url.pathname.match(/^\/api\/candidates\/([^/]+)\/publish-now$/);
  if (nowPublish && request.method === "POST") {
    return publishNow(decodeURIComponent(nowPublish[1] ?? ""), request, env, context);
  }

  const edit = url.pathname.match(/^\/api\/candidates\/([^/]+)$/);
  if (edit && request.method === "PUT") return editCandidate(decodeURIComponent(edit[1] ?? ""), request, env);
  const versions = url.pathname.match(/^\/api\/candidates\/([^/]+)\/versions$/);
  if (versions && request.method === "GET") {
    const id = decodeURIComponent(versions[1] ?? "");
    if (!await getCandidate(id, env)) return json({ error: "not_found" }, 404);
    const data = await env.DB.prepare(
      "SELECT id, content, action, created_at_utc AS createdAtUtc FROM content_versions WHERE candidate_id = ? ORDER BY created_at_utc DESC LIMIT 20",
    ).bind(id).all();
    return json(data.results);
  }
  return json({ error: "not_found" }, 404);
}

async function addActivity(request: Request, env: Env): Promise<Response> {
  const body = await readJson<ActivityRequest>(request);
  if (!body || !body.sourceType || !body.sourceId || !body.title || !body.content || !body.category) {
    return json({ error: "invalid_activity" }, 400);
  }

  const createdAt = new Date(body.createdAtUtc);
  if (Number.isNaN(createdAt.getTime())) return json({ error: "invalid_created_at" }, 400);

  const title = sanitize(body.title);
  const content = sanitize(body.content);
  const category = sanitize(body.category);
  if ([title.risk, content.risk, category.risk].some((risk) => risk === "Sensitive" || risk === "Blocked")) {
    return json({ error: "sensitive_activity", reasons: [...new Set([...title.reasons, ...content.reasons, ...category.reasons])] }, 422);
  }

  const hash = await sha256(content.sanitizedContent);
  const id = body.id || hash;
  const result = await env.DB.prepare(
    `INSERT OR IGNORE INTO activities
      (id, source_type, source_id, created_at_utc, title, content, category, content_hash, synced_at_utc, correlation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      body.sourceType,
      body.sourceId,
      createdAt.toISOString(),
      title.sanitizedContent,
      content.sanitizedContent,
      category.sanitizedContent,
      hash,
      new Date().toISOString(),
      body.correlationId ?? crypto.randomUUID(),
    )
    .run();
  return json({ id, duplicate: (result.meta.changes ?? 0) === 0 }, (result.meta.changes ?? 0) > 0 ? 201 : 200);
}

async function syncGitHubPublic(env: Env): Promise<number> {
  const username = env.GITHUB_USERNAME?.trim();
  if (!username) return 0;
  if (!/^[A-Za-z0-9-]{1,39}$/.test(username)) throw new Error("Invalid public GitHub username");
  let imported = 0;
  for (let page = 1; page <= 3; page++) {
    const response = await fetch(`https://api.github.com/users/${encodeURIComponent(username)}/events/public?per_page=100&page=${page}`, {
      headers: { "accept": "application/vnd.github+json", "user-agent": "SocialAI-Public-Activity-Collector" },
    });
    if (!response.ok) throw new HttpStatusError(response.status);
    const value: unknown = await response.json();
    if (!Array.isArray(value)) throw new Error("GitHub events API did not return a list");
    if (!value.length) break;
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const event = item as {
        id?: unknown; type?: unknown; created_at?: unknown; repo?: { name?: string };
        payload?: { action?: string; commits?: Array<{ message?: string }>;
          pull_request?: { title?: string }; issue?: { title?: string }; release?: { name?: string } };
      };
      if (typeof event.id !== "string" || typeof event.type !== "string" || typeof event.created_at !== "string") continue;
      const descriptions = event.type === "PushEvent"
        ? (event.payload?.commits ?? []).slice(0, 10).map((commit) => commit.message ?? "").filter(Boolean)
        : event.type === "PullRequestEvent" ? [event.payload?.pull_request?.title ?? ""]
          : event.type === "IssuesEvent" ? [event.payload?.issue?.title ?? ""]
            : event.type === "ReleaseEvent" ? [event.payload?.release?.name ?? ""] : [];
      for (let index = 0; index < descriptions.length; index++) {
        const message = descriptions[index]?.slice(0, 1800) ?? "";
        if (message.trim().length < 8) continue;
        const input: ActivityRequest = {
          id: await sha256(`github:${event.id}:${index}`),
          sourceType: "GitHub", sourceId: `${event.id}:${index}`,
          createdAtUtc: event.created_at, title: message.split("\n")[0]?.slice(0, 150) || "GitHub 공개 활동",
          content: message, category: "DevTip",
        };
        // addActivity validates and sanitizes exactly as the local collector does.
        const result = await addActivity(new Request("https://internal/api/activities", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
        }), env);
        if (result.status === 201) imported++;
        if (result.status >= 500) throw new Error("Failed to persist GitHub activity");
      }
    }
    if (value.length < 100) break;
  }
  return imported;
}

async function listInbox(env: Env): Promise<Response> {
  const items = await env.DB.prepare(
    `SELECT id, source_type AS sourceType, title, category, content,
            processed, created_at_utc AS createdAtUtc
       FROM activities WHERE deleted_at_utc IS NULL
       ORDER BY created_at_utc DESC LIMIT 100`,
  ).all();
  return json(items.results);
}

async function saveInbox(request: Request, env: Env): Promise<Response> {
  const body = await readJson<InboxRequest>(request);
  const text = body?.content?.trim() ?? "";
  if (!text || text.length > MAX_INPUT_LENGTH) return json({ error: "content_required_or_too_long" }, 400);
  const rawTitle = body?.title?.trim() || "새 콘텐츠";
  if (rawTitle.length > 150) return json({ error: "title_too_long" }, 400);
  const category = body?.category?.trim() || "Learning";
  const source = ["ChatGPT", "Codex", "GitHub", "Manual", "Other"].includes(body?.source ?? "")
    ? body?.source ?? "Manual" : "Manual";
  const cleaned = [sanitize(rawTitle), sanitize(text), sanitize(category)];
  if (cleaned.some((item) => item.risk === "Sensitive" || item.risk === "Blocked")) {
    return json({ error: "sensitive_content", reasons: [...new Set(cleaned.flatMap((item) => item.reasons))] }, 422);
  }
  const content = cleaned[1]?.sanitizedContent ?? "";
  const title = cleaned[0]?.sanitizedContent ?? "새 콘텐츠";
  const safeCategory = cleaned[2]?.sanitizedContent ?? "Learning";
  const hash = await sha256(`${source}\n${content}`);
  const now = new Date().toISOString();
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO activities
      (id, source_type, source_id, created_at_utc, title, content, category, content_hash, synced_at_utc, correlation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(hash, source, hash, now, title, content, safeCategory, await sha256(content), now, `inbox:${hash}`).run();
  const duplicate = (inserted.meta.changes ?? 0) === 0;
  const action = body?.action ?? "save";
  if (!["save", "generate", "summarize", "split", "direct"].includes(action)) return json({ error: "invalid_generation_mode" }, 400);
  if (duplicate || action === "save") return json({ id: hash, duplicate }, duplicate ? 200 : 201);
  // Input is preserved even when AI quota is exhausted or generation fails.
  return createFromActivity(hash, env, action, body?.style);
}

async function deleteInbox(id: string, env: Env): Promise<Response> {
  const result = await env.DB.prepare(
    "UPDATE activities SET deleted_at_utc = ? WHERE id = ? AND deleted_at_utc IS NULL",
  ).bind(new Date().toISOString(), id).run();
  return (result.meta.changes ?? 0) > 0 ? json({ deleted: true }) : json({ error: "not_found" }, 404);
}

async function generateFromInbox(id: string, request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ action?: string; style?: string }>(request);
  const action = body?.action === "direct" || body?.action === "summarize" || body?.action === "split" ? body.action : "generate";
  return createFromActivity(id, env, action, body?.style);
}

async function createFromActivity(id: string, env: Env, action: string, style?: string): Promise<Response> {
  const activity = await env.DB.prepare(
    "SELECT id, title, content, category FROM activities WHERE id = ? AND deleted_at_utc IS NULL",
  ).bind(id).first<{ id: string; title: string; content: string; category: string }>();
  if (!activity) return json({ error: "not_found" }, 404);
  const existing = await env.DB.prepare(
    "SELECT id FROM candidates WHERE source_activity_ids = ? AND generation_type = 'Original' AND deleted_at_utc IS NULL LIMIT 1",
  ).bind(JSON.stringify([id])).first<{ id: string }>();
  if (existing) return json({ error: "candidate_already_exists", id: existing.id }, 409);
  if (action === "direct" && activity.content.length > 500) return json({ error: "direct_post_too_long" }, 400);
  let texts: string[];
  try {
    if (action === "direct") texts = [activity.content];
    else if (action === "split") {
      const response = await compose(env, [`${activity.title}\n${activity.content.slice(0, 12000)}`], "SPLIT", style || "natural", true);
      texts = response.split(/\n\s*===POST===\s*\n/).map((item) => item.trim()).filter(Boolean);
      if (texts.length < 2 || texts.length > 4 || texts.some((item) => item.length > 500)) {
        throw new Error("AI가 2~4개의 독립 게시글로 분리하지 못했습니다. 원재료는 보관했습니다.");
      }
    } else texts = [await compose(env, [`${activity.title}\n${activity.content.slice(0, 12000)}`], action === "summarize" ? "SUMMARY" : "POST_GENERATION", style || "natural", true)];
  } catch (error) {
    return json({ error: "ai_generation_failed", detail: safeError(error), activitySaved: true, id }, 503);
  }
  const now = new Date().toISOString();
  const candidates: Candidate[] = [];
  for (let index = 0; index < texts.length; index++) {
    const cleaned = sanitize(texts[index] ?? "");
    if (!cleaned.sanitizedContent || cleaned.risk === "Sensitive" || cleaned.risk === "Blocked") return json({ error: "unsafe_ai_output" }, 422);
    candidates.push({
      id: crypto.randomUUID(), topic: action === "split" ? `${activity.title} (${index + 1})` : activity.title,
      content: cleaned.sanitizedContent, scheduledAtUtc: now, status: "Pending", risk: cleaned.risk,
      contentScore: 70, privacyScore: cleaned.privacyScore, sourceActivityIds: [activity.id],
      generationType: "Original", parentCandidateIds: [], createdAtUtc: now, updatedAtUtc: now,
      promptOption: action, lastPublishResult: null, correlationId: `inbox:${id}`,
    });
  }
  // D1 batch commits all generated posts together; no half-created split on API failure.
  await env.DB.batch(candidates.map((candidate) => candidateInsertStatement(candidate, env)));
  await env.DB.prepare("UPDATE activities SET processed = 1 WHERE id = ?").bind(id).run();
  return json({ id, candidates, candidate: candidates[0], duplicate: false }, 201);
}

async function listNotifications(env: Env): Promise<Response> {
  const events = await env.DB.prepare(
    "SELECT id, event_type AS type, details, created_at_utc AS createdAtUtc FROM system_events WHERE event_type IN ('NOTIFICATION', 'JOB_FAILED', 'PUBLISH_FAILED', 'PUBLISH_UNKNOWN') ORDER BY created_at_utc DESC LIMIT 60",
  ).all();
  return json(events.results);
}

async function operations(env: Env): Promise<Response> {
  const [latest, activityCount, usage, sources] = await Promise.all([
    env.DB.prepare("SELECT event_type AS type, details, created_at_utc AS createdAtUtc FROM system_events WHERE event_type IN ('JOB_SUCCESS', 'JOB_FAILED') ORDER BY created_at_utc DESC LIMIT 10").all(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM activities WHERE deleted_at_utc IS NULL").first<{ count: number }>(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM ai_usage WHERE usage_date = ?").bind(kstDate(new Date())).first<{ count: number }>(),
    env.DB.prepare("SELECT source_type AS source, COUNT(*) AS count, MAX(synced_at_utc) AS lastSyncedUtc FROM activities WHERE deleted_at_utc IS NULL GROUP BY source_type").all(),
  ]);
  return json({ recentJobs: latest.results, activities: activityCount?.count ?? 0, aiCallsToday: usage?.count ?? 0, aiDailyLimit: MAX_AI_CALLS_PER_DAY, sourceStatus: sources.results });
}

async function recordEvent(env: Env, type: string, details: unknown): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO system_events (id, event_type, created_at_utc, details) VALUES (?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), type, new Date().toISOString(), JSON.stringify(details)).run();
}

async function listCandidates(url: URL, env: Env): Promise<Response> {
  const status = url.searchParams.get("status");
  const allowed = ["Draft", "Pending", "Approved", "Rejected", "Published", "Failed", "Deleted"];
  if (status && !allowed.includes(status)) return json({ error: "invalid_status" }, 400);
  const offset = Math.max(0, Math.min(5000, Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0));
  const date = url.searchParams.get("date");
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: "invalid_date" }, 400);
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  clauses.push(status === "Deleted" ? "c.deleted_at_utc IS NOT NULL" : "c.deleted_at_utc IS NULL");
  if (status && status !== "Deleted") { clauses.push("c.status = ?"); params.push(status); }
  if (date) {
    const start = new Date(`${date}T00:00:00+09:00`);
    if (Number.isNaN(start.getTime()) || kstDate(start) !== date) return json({ error: "invalid_date" }, 400);
    clauses.push("c.created_at_utc >= ? AND c.created_at_utc < ?");
    params.push(start.toISOString(), new Date(start.getTime() + 86400000).toISOString());
  }
  const fields = `SELECT c.*, (SELECT group_concat(DISTINCT a.source_type)
    FROM json_each(c.source_activity_ids) links JOIN activities a ON a.id = links.value) AS source_types
    FROM candidates c`;
  const sort = status === "Deleted" ? "c.updated_at_utc DESC" : "c.scheduled_at_utc, c.created_at_utc DESC";
  const query = env.DB.prepare(`${fields} WHERE ${clauses.join(" AND ")} ORDER BY ${sort} LIMIT 100 OFFSET ?`).bind(...params, offset);
  const rows = await query.all<CandidateRow>();
  return json(rows.results.map((row) => ({ ...toCandidate(row), deletedAtUtc: row.deleted_at_utc ?? null })));
}

async function summary(env: Env): Promise<Response> {
  const rows = await env.DB.prepare("SELECT status, COUNT(*) AS count FROM candidates WHERE deleted_at_utc IS NULL GROUP BY status").all<{
    status: CandidateStatus;
    count: number;
  }>();
  const counts = Object.fromEntries(rows.results.map((row) => [row.status, row.count]));
  const simulated = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM candidates WHERE status = 'Published' AND last_publish_result = 'DRY_RUN' AND deleted_at_utc IS NULL",
  ).first<{ count: number }>();
  return json({
    pending: counts.Pending ?? 0,
    approved: counts.Approved ?? 0,
    published: (counts.Published ?? 0) - (simulated?.count ?? 0),
    legacySimulated: simulated?.count ?? 0,
    failed: counts.Failed ?? 0,
    rejected: counts.Rejected ?? 0,
    deleted: (await env.DB.prepare("SELECT COUNT(*) AS count FROM candidates WHERE deleted_at_utc IS NOT NULL").first<{count:number}>())?.count ?? 0,
  });
}

async function transition(id: string, target: CandidateStatus, env: Env): Promise<Response> {
  const candidate = await getCandidate(id, env);
  if (!candidate) return json({ error: "not_found" }, 404);
  if (!canTransition(candidate.status, target)) return json({ error: "invalid_status_transition" }, 409);
  if (target === "Approved" && (candidate.risk === "Sensitive" || candidate.risk === "Blocked")) {
    return json({ error: "sensitive_candidate_cannot_be_approved" }, 422);
  }

  const now = new Date().toISOString();
  const updated = await env.DB.prepare(
    `UPDATE candidates SET status = ?, updated_at_utc = ?
     WHERE id = ? AND deleted_at_utc IS NULL AND status = ?
       AND NOT EXISTS(SELECT 1 FROM system_events WHERE id = ?)` ,
  ).bind(target, now, id, candidate.status, `publish:threads:${id}`).run();
  if (!(updated.meta.changes ?? 0)) return json({ error: "candidate_changed_or_publishing" }, 409);
  await addHistory(env, id, candidate.status, target);
  return json({ ...candidate, status: target, updatedAtUtc: now });
}

async function addHistory(env: Env, id: string, previous: string, target: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO approval_history (id, candidate_id, previous_status, new_status, channel, actor, created_at_utc) VALUES (?, ?, ?, ?, 'PWA', 'owner', ?)",
  ).bind(crypto.randomUUID(), id, previous, target, new Date().toISOString()).run();
}

function requestedSchedule(value: unknown): string | null {
  if (typeof value !== "string" || !value || !Number.isFinite(Date.parse(value))) return null;
  const when = new Date(value);
  return when.getTime() > Date.now() + 15000 ? when.toISOString() : null;
}

function kstDayRange(utcIso: string): [string, string] {
  const date = kstDate(new Date(utcIso));
  const beginning = new Date(`${date}T00:00:00+09:00`);
  return [beginning.toISOString(), new Date(beginning.getTime() + 86400000).toISOString()];
}

async function availableDailyCapacity(env: Env, slot: string, excludeId = ""): Promise<boolean> {
  const [start, end] = kstDayRange(slot);
  const used = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM candidates
     WHERE id != ? AND deleted_at_utc IS NULL AND status IN ('Approved', 'Published')
       AND scheduled_at_utc >= ? AND scheduled_at_utc < ?
       AND (last_publish_result IS NULL OR last_publish_result != 'DRY_RUN')`,
  ).bind(excludeId, start, end).first<{ count: number }>();
  return (used?.count ?? 0) < MAX_DAILY_POSTS;
}

async function nextFreeSlot(env: Env): Promise<string | null> {
  const now = Date.now();
  for (let day = 0; day < 60; day++) {
    const date = new Date(now + day * 86400000);
    for (const slot of POST_SLOTS) {
      const at = resolveKstSlotUtc(date, slot);
      if (Date.parse(at) <= now + 15000) continue;
      if (!await availableDailyCapacity(env, at)) break;
      const occupied = await env.DB.prepare(
        "SELECT id FROM candidates WHERE deleted_at_utc IS NULL AND status = 'Approved' AND scheduled_at_utc = ? LIMIT 1",
      ).bind(at).first();
      if (!occupied) return at;
    }
  }
  return null;
}

async function approveCandidate(id: string, request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ scheduledAtUtc?: string; mode?: string }>(request);
  const candidate = await getCandidate(id, env);
  if (!candidate) return json({ error: "not_found" }, 404);
  if (!canTransition(candidate.status, "Approved")) return json({ error: "invalid_status_transition" }, 409);
  if (candidate.risk === "Sensitive" || candidate.risk === "Blocked") return json({ error: "unsafe_content" }, 422);
  const slot = body?.mode === "manual" ? requestedSchedule(body.scheduledAtUtc) : await nextFreeSlot(env);
  if (!slot) return json({ error: "invalid_schedule_or_no_free_slot" }, 400);
  if (!await availableDailyCapacity(env, slot, id)) return json({ error: "daily_post_limit_four" }, 409);
  const now = new Date().toISOString();
  const [dayStart, dayEnd] = kstDayRange(slot);
  const updated = await env.DB.prepare(
    `UPDATE candidates SET status = 'Approved', scheduled_at_utc = ?, updated_at_utc = ?
     WHERE id = ? AND status = ? AND deleted_at_utc IS NULL
       AND NOT EXISTS(SELECT 1 FROM candidates WHERE id != ? AND status = 'Approved' AND deleted_at_utc IS NULL AND scheduled_at_utc = ?)
       AND NOT EXISTS(SELECT 1 FROM system_events WHERE id = ?)
       AND (SELECT COUNT(*) FROM candidates booked WHERE booked.id != ?
         AND booked.deleted_at_utc IS NULL AND booked.status IN ('Approved','Published')
         AND booked.scheduled_at_utc >= ? AND booked.scheduled_at_utc < ?
         AND (booked.last_publish_result IS NULL OR booked.last_publish_result != 'DRY_RUN')) < ?`,
  ).bind(slot, now, id, candidate.status, id, slot, `publish:threads:${id}`, id, dayStart, dayEnd, MAX_DAILY_POSTS).run();
  if (!(updated.meta.changes ?? 0)) return json({ error: "schedule_conflict_or_candidate_changed" }, 409);
  await addHistory(env, id, candidate.status, "Approved");
  return json({ ...candidate, status: "Approved", scheduledAtUtc: slot, updatedAtUtc: now });
}

async function rescheduleCandidate(id: string, request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ scheduledAtUtc?: string }>(request);
  const slot = requestedSchedule(body?.scheduledAtUtc);
  if (!slot) return json({ error: "future_schedule_required" }, 400);
  if (!await availableDailyCapacity(env, slot, id)) return json({ error: "daily_post_limit_four" }, 409);
  const [dayStart, dayEnd] = kstDayRange(slot);
  const changed = await env.DB.prepare(
    `UPDATE candidates SET scheduled_at_utc = ?, updated_at_utc = ?
     WHERE id = ? AND status = 'Approved' AND deleted_at_utc IS NULL
       AND NOT EXISTS(SELECT 1 FROM candidates WHERE id != ? AND status = 'Approved' AND deleted_at_utc IS NULL AND scheduled_at_utc = ?)
       AND NOT EXISTS(SELECT 1 FROM system_events WHERE id = ?)
       AND (SELECT COUNT(*) FROM candidates booked WHERE booked.id != ?
         AND booked.deleted_at_utc IS NULL AND booked.status IN ('Approved','Published')
         AND booked.scheduled_at_utc >= ? AND booked.scheduled_at_utc < ?
         AND (booked.last_publish_result IS NULL OR booked.last_publish_result != 'DRY_RUN')) < ?`,
  ).bind(slot, new Date().toISOString(), id, id, slot, `publish:threads:${id}`, id, dayStart, dayEnd, MAX_DAILY_POSTS).run();
  if (!(changed.meta.changes ?? 0)) return json({ error: "schedule_conflict_or_candidate_changed" }, 409);
  await addHistory(env, id, "Approved", "Rescheduled");
  return json({ scheduledAtUtc: slot });
}

async function deleteCandidate(id: string, env: Env): Promise<Response> {
  const existing = await getCandidate(id, env);
  if (!existing || existing.status === "Published") return json({ error: "not_found_or_published" }, 409);
  const updated = await env.DB.prepare(
    "UPDATE candidates SET deleted_at_utc = ?, updated_at_utc = ? WHERE id = ? AND deleted_at_utc IS NULL AND NOT EXISTS(SELECT 1 FROM system_events WHERE id = ?)",
  ).bind(new Date().toISOString(), new Date().toISOString(), id, `publish:threads:${id}`).run();
  if (!(updated.meta.changes ?? 0)) return json({ error: "candidate_changed_or_publishing" }, 409);
  await addHistory(env, id, existing.status, "Deleted");
  return json({ deleted: true });
}

async function restoreCandidate(id: string, env: Env): Promise<Response> {
  const now = new Date().toISOString();
  const updated = await env.DB.prepare(
    "UPDATE candidates SET deleted_at_utc = NULL, status = 'Pending', updated_at_utc = ? WHERE id = ? AND deleted_at_utc IS NOT NULL",
  ).bind(now, id).run();
  if (!(updated.meta.changes ?? 0)) return json({ error: "not_found" }, 404);
  await addHistory(env, id, "Deleted", "Pending");
  return json({ restored: true, status: "Pending" });
}

async function editCandidate(id: string, request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ content: string; approve?: boolean }>(request);
  const existing = await getCandidate(id, env);
  if (!existing) return json({ error: "not_found" }, 404);
  if (existing.status === "Published" || existing.status === "Rejected") {
    return json({ error: "final_candidate_cannot_be_edited" }, 409);
  }
  if (!body?.content?.trim() || body.content.length > 500) return json({ error: "content_required_or_too_long" }, 400);
  const cleaned = sanitize(body.content);
  if (cleaned.risk === "Sensitive" || cleaned.risk === "Blocked") {
    return json({ error: "sensitive_content", reasons: cleaned.reasons }, 422);
  }

  const status: CandidateStatus = "Pending";
  const now = new Date().toISOString();
  await env.DB.prepare("INSERT INTO content_versions (id,candidate_id,content,action,created_at_utc) VALUES (?,?,?,?,?)")
    .bind(crypto.randomUUID(), id, existing.content, "BEFORE_EDIT", now).run();
  const updated = await env.DB.prepare(
    `UPDATE candidates SET content = ?, status = ?, risk = ?, privacy_score = ?, updated_at_utc = ?
     WHERE id = ? AND deleted_at_utc IS NULL AND NOT EXISTS(SELECT 1 FROM system_events WHERE id = ?)`,
  )
    .bind(cleaned.sanitizedContent, status, cleaned.risk, cleaned.privacyScore, now, id, `publish:threads:${id}`)
    .run();
  if (!(updated.meta.changes ?? 0)) return json({ error: "candidate_changed_or_publishing" }, 409);
  if (existing.status === "Approved") await addHistory(env, id, existing.status, "Pending");
  if (body.approve) return approveCandidate(id, new Request("https://internal/approve", { method: "POST", body: "{}" }), env);
  return json({ ...existing, content: cleaned.sanitizedContent, status, risk: cleaned.risk, privacyScore: cleaned.privacyScore, updatedAtUtc: now });
}

async function mergePreview(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ candidateIds: string[]; style?: string }>(request);
  const ids = [...new Set(body?.candidateIds ?? [])];
  if (ids.length < 2 || ids.length > 4) return json({ error: "select_between_2_and_4_candidates" }, 400);
  const sources = await loadCandidates(ids, env);
  if (sources.length !== ids.length) return json({ error: "candidate_not_found" }, 404);
  if (sources.some((source) => source.status !== "Pending")) return json({ error: "only_pending_candidates_can_merge" }, 409);

  const content = await compose(
    env,
    sources.map((source) => source.content),
    "MERGE",
    body?.style ?? "natural",
    true,
  );
  const now = new Date().toISOString();
  const candidate: Candidate = {
    id: crypto.randomUUID(),
    topic: [...new Set(sources.map((source) => source.topic))].join(" + "),
    content,
    scheduledAtUtc: sources.map((source) => source.scheduledAtUtc).sort()[0] ?? now,
    status: "Draft",
    risk: maxRisk(sources.map((source) => source.risk)),
    contentScore: Math.max(...sources.map((source) => source.contentScore)),
    privacyScore: Math.max(...sources.map((source) => source.privacyScore)),
    sourceActivityIds: [...new Set(sources.flatMap((source) => source.sourceActivityIds))],
    generationType: "Merged",
    parentCandidateIds: sources.map((source) => source.id),
    createdAtUtc: now,
    updatedAtUtc: now,
    promptOption: body?.style ?? "natural",
    lastPublishResult: null,
    correlationId: sources[0]?.correlationId ?? crypto.randomUUID(),
  };
  return json(candidate);
}

async function saveMerge(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ candidate: Candidate }>(request);
  const candidate = body?.candidate;
  if (!candidate || candidate.generationType !== "Merged" || candidate.parentCandidateIds.length < 2 || candidate.parentCandidateIds.length > 4) {
    return json({ error: "invalid_merge_candidate" }, 400);
  }
  if (candidate.content.length > 500) return json({ error: "content_too_long" }, 400);
  const parents = await loadCandidates([...new Set(candidate.parentCandidateIds)], env);
  if (parents.length !== candidate.parentCandidateIds.length || parents.some((item) => item.status !== "Pending")) return json({ error: "invalid_merge_parents" }, 409);
  const cleaned = sanitize(candidate.content);
  if (cleaned.risk === "Sensitive" || cleaned.risk === "Blocked") {
    return json({ error: "sensitive_content", reasons: cleaned.reasons }, 422);
  }
  const saved: Candidate = {
    ...candidate,
    id: crypto.randomUUID(),
    topic: parents.map((item) => item.topic).join(" + ").slice(0, 150),
    content: cleaned.sanitizedContent,
    status: "Pending",
    risk: cleaned.risk,
    privacyScore: cleaned.privacyScore,
    sourceActivityIds: [...new Set(parents.flatMap((item) => item.sourceActivityIds))],
    parentCandidateIds: parents.map((item) => item.id),
    scheduledAtUtc: new Date().toISOString(),
    lastPublishResult: null,
    createdAtUtc: new Date().toISOString(),
    updatedAtUtc: new Date().toISOString(),
  };
  await upsertCandidate(saved, env);
  return json(saved, 201);
}

async function rewritePreview(id: string, request: Request, env: Env): Promise<Response> {
  const source = await getCandidate(id, env);
  if (!source) return json({ error: "not_found" }, 404);
  if (source.status !== "Pending") return json({ error: "only_pending_candidates_can_rewrite" }, 409);
  const body = await readJson<{ style?: string }>(request);
  const now = new Date().toISOString();
  return json({
    ...source,
    id: crypto.randomUUID(),
    content: await compose(env, [source.content], "REWRITE", body?.style ?? "natural", true),
    status: "Draft",
    generationType: "Rewrite",
    parentCandidateIds: [source.id],
    promptOption: body?.style ?? "natural",
    createdAtUtc: now,
    updatedAtUtc: now,
  } satisfies Candidate);
}

async function savePushSubscription(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ endpoint: string; keys: { p256dh: string; auth: string } }>(request);
  if (!body?.endpoint?.startsWith("https://") || !body.keys?.p256dh || !body.keys?.auth) {
    return json({ error: "invalid_subscription" }, 400);
  }
  const id = await sha256(body.endpoint);
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, created_at_utc)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth`,
  )
    .bind(id, body.endpoint, body.keys.p256dh, body.keys.auth, new Date().toISOString())
    .run();
  return new Response(null, { status: 204 });
}

async function curate(env: Env, context: ExecutionContext): Promise<number> {
  const rows = await env.DB.prepare(
    "SELECT id, title, content, category, correlation_id FROM activities WHERE processed = 0 AND deleted_at_utc IS NULL ORDER BY created_at_utc LIMIT 200",
  ).all<ActivityRow>();
  if (rows.results.length === 0) return 0;

  const groups = new Map<string, ActivityRow[]>();
  for (const activity of rows.results) {
    const key = activity.category || "Learning";
    groups.set(key, [...(groups.get(key) ?? []), activity]);
  }
  const selected = [...groups.entries()].sort((left, right) => right[1].length - left[1].length).slice(0, MAX_DAILY_POSTS);
  let created = 0;
  const processed: string[] = [];
  for (let index = 0; index < selected.length; index++) {
    const [topic, activities] = selected[index] as [string, ActivityRow[]];
    const cleaned = activities.map((activity) => sanitize(`${activity.title}\n${activity.content}`));
    if (cleaned.some((item) => item.risk === "Sensitive" || item.risk === "Blocked")) continue;
    const now = new Date();
    let generated: string;
    try {
      generated = await compose(env, cleaned.map((item) => item.sanitizedContent), "POST_GENERATION", "natural", true);
    } catch (error) {
      await recordEvent(env, "JOB_FAILED", { job: "curate_ai", topic, error: safeError(error) });
      continue;
    }
    const resultCheck = sanitize(generated);
    if (resultCheck.risk === "Sensitive" || resultCheck.risk === "Blocked") continue;
    const candidate: Candidate = {
      id: crypto.randomUUID(),
      topic,
      content: resultCheck.sanitizedContent,
      scheduledAtUtc: now.toISOString(), // Pending has no actual reservation until approval.
      status: "Pending",
      risk: maxRisk(cleaned.map((item) => item.risk)),
      contentScore: 70,
      privacyScore: Math.max(...cleaned.map((item) => item.privacyScore)),
      sourceActivityIds: activities.map((activity) => activity.id),
      generationType: "Original",
      parentCandidateIds: [],
      createdAtUtc: now.toISOString(),
      updatedAtUtc: now.toISOString(),
      promptOption: null,
      lastPublishResult: null,
      correlationId: activities[0]?.correlation_id ?? crypto.randomUUID(),
    };
    await upsertCandidate(candidate, env);
    processed.push(...activities.map((activity) => activity.id));
    created++;
  }

  const statements = processed.map((id) => env.DB.prepare("UPDATE activities SET processed = 1 WHERE id = ?").bind(id));
  if (statements.length > 0) await env.DB.batch(statements);
  if (created > 0) context.waitUntil(notify(env, `candidate-${kstDate(new Date())}`, "게시 후보가 준비됐습니다", `오늘 확인할 글 ${created}개가 있습니다.`, "/#today"));
  return created;
}

async function publishDue(env: Env, context: ExecutionContext, onlyId?: string): Promise<number> {
  const rows = await env.DB.prepare(
    `SELECT * FROM candidates WHERE status = 'Approved' AND risk IN ('Safe', 'Review') AND deleted_at_utc IS NULL
     AND scheduled_at_utc <= ?
     AND NOT EXISTS(SELECT 1 FROM system_events WHERE id = ('publish:threads:' || candidates.id))
     ${onlyId ? "AND id = ?" : ""}
     ORDER BY scheduled_at_utc LIMIT ${onlyId ? 1 : 4}`,
  )
    .bind(...(onlyId ? [new Date().toISOString(), onlyId] : [new Date().toISOString()]))
    .all<CandidateRow>();
  let published = 0;
  for (const row of rows.results) {
    const candidate = toCandidate(row);
    if (!isPublishEligible(candidate)) continue;
    const mode = publishMode(env);
    if (mode !== "LIVE") {
      // Dry runs are observations, not publishes. Never advance state or claim the durable lock.
      await env.DB.prepare(
        "INSERT OR IGNORE INTO system_events (id, event_type, created_at_utc, details) VALUES (?, 'DRY_RUN', ?, ?)",
      ).bind(`dryrun:${candidate.id}:${candidate.scheduledAtUtc}`, new Date().toISOString(), JSON.stringify({ candidateId: candidate.id })).run();
      continue;
    }

    const day = kstDate(new Date());
    const start = new Date(`${day}T00:00:00+09:00`).toISOString();
    const end = new Date(new Date(`${day}T00:00:00+09:00`).getTime() + 86400000).toISOString();
    const count = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM candidates WHERE status = 'Published'
         AND updated_at_utc >= ? AND updated_at_utc < ? AND (last_publish_result IS NULL OR last_publish_result != 'DRY_RUN')`,
    ).bind(start, end).first<{count:number}>();
    if ((count?.count ?? 0) >= MAX_DAILY_POSTS) break;

    const lockId = `publish:threads:${candidate.id}`;
    const lock = await env.DB.prepare(
      `INSERT OR IGNORE INTO system_events (id, event_type, created_at_utc)
       SELECT ?, 'PUBLISH_LOCK', ? WHERE EXISTS
         (SELECT 1 FROM candidates WHERE id = ? AND status = 'Approved' AND deleted_at_utc IS NULL AND scheduled_at_utc <= ?)`,
    )
      .bind(lockId, new Date().toISOString(), candidate.id, new Date().toISOString())
      .run();
    if ((lock.meta.changes ?? 0) === 0) continue;

    try {
      // Do not retry an uncertain HTTP publish: it may already exist on Threads.
      const result = await publishThreads(candidate.content, env);
      const update = await env.DB.prepare(
        `UPDATE candidates SET status = 'Published', last_publish_result = ?, updated_at_utc = ?
         WHERE id = ? AND status = 'Approved' AND deleted_at_utc IS NULL`,
      )
        .bind(result, new Date().toISOString(), candidate.id)
        .run();
      if (!(update.meta.changes ?? 0)) {
        await recordEvent(env, "PUBLISH_UNKNOWN", { candidateId: candidate.id, cause: "external_published_database_write_failed" });
        throw new Error("External publish succeeded, but candidate status update did not complete");
      }
      context.waitUntil(notify(env, `published-${candidate.id}`, "Threads 게시 완료", candidate.topic, "/#history"));
      published++;
      break; // At most one real post per cron tick; overdue jobs catch up gradually.
    } catch (error) {
      const detail = publicationFailure(error);
      // Preserve lock for ambiguous outcomes. Never automatically duplicate a possibly published post.
      const knownFailure = error instanceof HttpStatusError && [400, 401, 403, 404, 422].includes(error.status);
      if (knownFailure) await env.DB.prepare("DELETE FROM system_events WHERE id = ?").bind(lockId).run();
      await env.DB.prepare(
        "UPDATE candidates SET status = 'Failed', last_publish_result = ?, updated_at_utc = ? WHERE id = ? AND status = 'Approved'",
      ).bind(detail, new Date().toISOString(), candidate.id).run();
      await recordEvent(env, knownFailure ? "PUBLISH_FAILED" : "PUBLISH_UNKNOWN", { candidateId: candidate.id, topic: candidate.topic, reason: detail, knownFailure });
      context.waitUntil(notify(env, `failed-${candidate.id}-${Date.now()}`, "Threads 게시 실패", `${candidate.topic}: ${detail}`, "/#history"));
    }
  }
  return published;
}

async function publishNow(id: string, request: Request, env: Env, context: ExecutionContext): Promise<Response> {
  const body = await readJson<{ confirm?: boolean }>(request);
  if (body?.confirm !== true) return json({ error: "explicit_confirmation_required" }, 400);
  if (publishMode(env) !== "LIVE") return json({ error: "live_mode_required" }, 409);
  const candidate = await getCandidate(id, env);
  if (!candidate || !["Pending", "Approved"].includes(candidate.status)) return json({ error: "candidate_not_publishable" }, 409);
  if (candidate.risk !== "Safe" && candidate.risk !== "Review") return json({ error: "unsafe_candidate" }, 422);
  if (candidate.content.length > 500) return json({ error: "content_too_long" }, 422);
  const now = new Date().toISOString();
  if (!await availableDailyCapacity(env, now, id)) return json({ error: "daily_post_limit_four" }, 409);
  const [dayStart, dayEnd] = kstDayRange(now);
  const updated = await env.DB.prepare(
    `UPDATE candidates SET status = 'Approved', scheduled_at_utc = ?, updated_at_utc = ?
     WHERE id = ? AND status IN ('Pending','Approved') AND deleted_at_utc IS NULL
     AND NOT EXISTS(SELECT 1 FROM system_events WHERE id = ?)
     AND (SELECT COUNT(*) FROM candidates booked WHERE booked.id != ?
       AND booked.deleted_at_utc IS NULL AND booked.status IN ('Approved','Published')
       AND booked.scheduled_at_utc >= ? AND booked.scheduled_at_utc < ?
       AND (booked.last_publish_result IS NULL OR booked.last_publish_result != 'DRY_RUN')) < ?`,
  ).bind(now, now, id, `publish:threads:${id}`, id, dayStart, dayEnd, MAX_DAILY_POSTS).run();
  if (!(updated.meta.changes ?? 0)) return json({ error: "candidate_changed_or_daily_limit_reached" }, 409);
  if (candidate.status === "Pending") await addHistory(env, id, "Pending", "Approved");
  const count = await publishDue(env, context, id);
  const latest = await getCandidate(id, env);
  return json({ published: count > 0, status: latest?.status ?? "Unknown", result: latest?.lastPublishResult ?? null });
}

async function compose(env: Env, source: string[], purpose: string, style = "natural", strict = false): Promise<string> {
  const fallback = source.map((item) => item.trim()).filter(Boolean).join("\n\n").slice(0, 480);
  const usageDate = kstDate(new Date());
  const usage = await env.DB.prepare("SELECT COUNT(*) AS count FROM ai_usage WHERE usage_date = ?").bind(usageDate).first<{ count: number }>();
  if ((usage?.count ?? 0) >= MAX_AI_CALLS_PER_DAY) {
    if (strict) throw new Error("AI 일일 사용 제한에 도달했습니다. 원재료는 보관됐습니다.");
    return fallback;
  }

  try {
    await env.DB.prepare(
      "INSERT INTO ai_usage (id, usage_date, model, purpose, created_at_utc) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(crypto.randomUUID(), usageDate, env.AI_MODEL, purpose, new Date().toISOString())
      .run();
    const prompt = [
      purpose === "SPLIT"
        ? "다음 근거에서 독립적인 기술 주제 2~4개를 골라 각각 500자 이하 한국어 Threads 글로 작성한다. 글과 글 사이에는 정확히 줄바꿈 ===POST=== 줄바꿈을 넣는다. 해당 구분 문자열 외의 설명은 쓰지 않는다."
        : "다음 근거에만 기반해 한국어 Threads 글을 작성한다.",
      "회사명, 서비스명, 내부 URL, DB/프로시저명, 사람 이름, 수치 성과를 만들거나 노출하지 않는다.",
      "허위·과장·클릭베이트 없이 살짝 관심을 끄는 자연스러운 문체를 사용한다.",
      purpose === "SPLIT" ? "각 글은 500자 이내이며 독립적으로 이해 가능해야 한다." : "500자 이내이며 결과만 출력한다.",
      `작업=${purpose}, 스타일=${style}`,
      ...source.map((item, index) => `[근거 ${index + 1}] ${item}`),
    ].join("\n");
    const output = await env.AI.run(env.AI_MODEL, {
      messages: [{ role: "user", content: prompt }],
      max_tokens: purpose === "SPLIT" ? 700 : 240,
      temperature: 0.5,
    });
    const response = readAiText(output)?.trim();
    if (!response) {
      if (strict) throw new Error("AI 응답이 비어 있습니다.");
      return fallback;
    }
    const cleaned = sanitize(response);
    if (cleaned.risk === "Sensitive" || cleaned.risk === "Blocked") {
      if (strict) throw new Error("AI 결과에서 민감정보가 감지됐습니다.");
      return fallback;
    }
    return cleaned.sanitizedContent.slice(0, purpose === "SPLIT" ? 1900 : 500);
  } catch (error) {
    console.warn("Workers AI fallback used", safeError(error));
    if (strict) throw error;
    return fallback;
  }
}
async function logThreadsApiError(
  response: Response,
  stage: string,
  token: string
): Promise<void> {
  const data = await response.json().catch(() => null) as {
    error?: {
      code?: number;
      error_subcode?: number;
      type?: string;
      message?: string;
    };
  } | null;

  const error = data?.error;

  console.error("THREADS_API_ERROR", {
    stage,
    httpStatus: response.status,
    code: error?.code ?? null,
    subcode: error?.error_subcode ?? null,
    type: error?.type ?? null,
    message: (error?.message ?? "No error details")
      .replaceAll(token, "[REDACTED]")
      .slice(0, 300)
  });
}

async function publishThreads(text: string, env: Env): Promise<string> {
  if (!env.THREADS_ACCESS_TOKEN) throw new Error("Threads token is not configured");
  const containerResponse = await fetch("https://graph.threads.net/me/threads", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ media_type: "TEXT", text, access_token: env.THREADS_ACCESS_TOKEN }),
  });
  if (!containerResponse.ok) {
  await logThreadsApiError(
    containerResponse,
    "CREATE_CONTAINER",
    env.THREADS_ACCESS_TOKEN
  );
  throw new HttpStatusError(containerResponse.status);
}
  const container = (await containerResponse.json()) as { id?: string };
  if (!container.id) throw new Error("Threads did not return a container id");
  const publishResponse = await fetch("https://graph.threads.net/me/threads_publish", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ creation_id: container.id, access_token: env.THREADS_ACCESS_TOKEN }),
  });
  if (!publishResponse.ok) {
  await logThreadsApiError(
    publishResponse,
    "PUBLISH_POST",
    env.THREADS_ACCESS_TOKEN
  );
  throw new HttpStatusError(publishResponse.status);
}
  const published = (await publishResponse.json()) as { id?: string };
  return published.id ?? "PUBLISHED";
}

async function notify(env: Env, eventId: string, title: string, body: string, url: string): Promise<void> {
  const recorded = await env.DB.prepare(
    "INSERT OR IGNORE INTO system_events (id, event_type, created_at_utc, details) VALUES (?, 'NOTIFICATION', ?, ?)",
  )
    .bind(`notification:${eventId}`, new Date().toISOString(), JSON.stringify({ title, body, url }))
    .run();
  if ((recorded.meta.changes ?? 0) === 0) return;

  const pushSucceeded = await sendPush(env, title, body, url);
  if (!pushSucceeded) await sendTelegram(env, title, body, url);
}

async function sendPush(env: Env, title: string, body: string, url: string): Promise<boolean> {
  if (!env.VAPID_SUBJECT || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return false;
  const rows = await env.DB.prepare("SELECT id, endpoint, p256dh, auth FROM push_subscriptions").all<{
    id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }>();
  let success = false;
  for (const row of rows.results) {
    try {
      const subscription: PushSubscription = {
        endpoint: row.endpoint,
        expirationTime: null,
        keys: { p256dh: row.p256dh, auth: row.auth },
      };
      const payload = await buildPushPayload(
        { data: JSON.stringify({ title, body, url }), options: { ttl: 300 } },
        subscription,
        { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY },
      );
      const response = await fetch(subscription.endpoint, payload);
      if (response.ok) success = true;
      if (response.status === 404 || response.status === 410) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(row.id).run();
      }
    } catch (error) {
      console.warn("Push delivery failed", row.id, safeError(error));
    }
  }
  return success;
}

async function sendTelegram(env: Env, title: string, body: string, url: string): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: `${title}\n\n${body}\n\n${url}`, disable_web_page_preview: true }),
  });
}

function candidateInsertStatement(candidate: Candidate, env: Env): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO candidates
     (id, topic, content, scheduled_at_utc, status, risk, content_score, privacy_score,
      source_activity_ids, generation_type, parent_candidate_ids, created_at_utc, updated_at_utc,
      prompt_option, last_publish_result, correlation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
      topic=excluded.topic, content=excluded.content, scheduled_at_utc=excluded.scheduled_at_utc,
      status=excluded.status, risk=excluded.risk, content_score=excluded.content_score,
      privacy_score=excluded.privacy_score, source_activity_ids=excluded.source_activity_ids,
      generation_type=excluded.generation_type, parent_candidate_ids=excluded.parent_candidate_ids,
      updated_at_utc=excluded.updated_at_utc, prompt_option=excluded.prompt_option,
      last_publish_result=excluded.last_publish_result, correlation_id=excluded.correlation_id`,
  )
    .bind(
      candidate.id,
      candidate.topic,
      candidate.content,
      candidate.scheduledAtUtc,
      candidate.status,
      candidate.risk,
      candidate.contentScore,
      candidate.privacyScore,
      JSON.stringify(candidate.sourceActivityIds),
      candidate.generationType,
      JSON.stringify(candidate.parentCandidateIds),
      candidate.createdAtUtc,
      candidate.updatedAtUtc,
      candidate.promptOption,
      candidate.lastPublishResult,
      candidate.correlationId,
    );
}

async function upsertCandidate(candidate: Candidate, env: Env): Promise<void> {
  await candidateInsertStatement(candidate, env).run();
}

async function getCandidate(id: string, env: Env): Promise<Candidate | null> {
  const row = await env.DB.prepare("SELECT * FROM candidates WHERE id = ? AND deleted_at_utc IS NULL").bind(id).first<CandidateRow>();
  return row ? toCandidate(row) : null;
}

async function loadCandidates(ids: string[], env: Env): Promise<Candidate[]> {
  const result: Candidate[] = [];
  for (const id of ids) {
    const candidate = await getCandidate(id, env);
    if (candidate) result.push(candidate);
  }
  return result;
}

function toCandidate(row: CandidateRow): Candidate {
  return {
    id: row.id,
    topic: row.topic,
    content: row.content,
    scheduledAtUtc: row.scheduled_at_utc,
    status: row.status,
    risk: row.risk,
    contentScore: row.content_score,
    privacyScore: row.privacy_score,
    sourceActivityIds: parseStringArray(row.source_activity_ids),
    generationType: row.generation_type,
    parentCandidateIds: parseStringArray(row.parent_candidate_ids),
    createdAtUtc: row.created_at_utc,
    updatedAtUtc: row.updated_at_utc,
    promptOption: row.prompt_option,
    lastPublishResult: row.last_publish_result,
    correlationId: row.correlation_id,
    sourceTypes: row.source_types ?? null,
  };
}

async function authorize(request: Request, env: Env, collectorAllowed: boolean): Promise<boolean> {
  const supplied = request.headers.get("X-SocialAI-Key") ?? "";
  if (!supplied) return false;
  const suppliedHash = await sha256(supplied);
  const expected = collectorAllowed ? [env.ADMIN_KEY, env.COLLECTOR_KEY] : [env.ADMIN_KEY];
  for (const value of expected.filter(Boolean)) {
    if ((await sha256(value)) === suppliedHash) return true;
  }
  return false;
}

function withAssetSecurity(response: Response): Response {
  const secured = new Response(response.body, response);
  secured.headers.set("X-Content-Type-Options", "nosniff");
  secured.headers.set("X-Frame-Options", "DENY");
  secured.headers.set("Referrer-Policy", "no-referrer");
  secured.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  return secured;
}

function maxRisk(risks: RiskLevel[]): RiskLevel {
  const order: RiskLevel[] = ["Safe", "Review", "Sensitive", "Blocked"];
  return risks.sort((left, right) => order.indexOf(right) - order.indexOf(left))[0] ?? "Safe";
}

function readAiText(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { response?: unknown; result?: { response?: unknown } };
  if (typeof candidate.response === "string") return candidate.response;
  return typeof candidate.result?.response === "string" ? candidate.result.response : null;
}

async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

function parseStringArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function kstDate(date: Date): string {
  return new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function publishMode(env: Env): "DRY_RUN" | "LIVE" {
  return env.PUBLISH_MODE?.toUpperCase() === "LIVE" ? "LIVE" : "DRY_RUN";
}

function safeError(error: unknown): string {
  if (error instanceof HttpStatusError) return `HTTP ${error.status}`;
  if (error instanceof Error) return error.message.slice(0, 300);
  return "Unknown error";
}

function publicationFailure(error: unknown): string {
  if (error instanceof HttpStatusError) {
    if (error.status === 401 || error.status === 403) return `HTTP ${error.status}: Threads 접근 토큰 또는 권한을 확인하세요.`;
    if (error.status === 429) return "HTTP 429: API 요청 제한. 자동 재시도하지 않았습니다.";
    if (error.status >= 500) return `HTTP ${error.status}: Threads 서비스 오류. 실제 게시 여부를 확인하세요.`;
    return `HTTP ${error.status}: 게시 내용 또는 API 요청을 확인하세요.`;
  }
  return "게시 성공 여부를 확신할 수 없습니다. Threads 계정에서 실제 게시 여부를 먼저 확인하세요.";
}

class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}
