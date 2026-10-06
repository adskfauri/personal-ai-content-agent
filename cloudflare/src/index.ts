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
}

interface ActivityRow {
  id: string;
  title: string;
  content: string;
  category: string;
  correlation_id: string | null;
}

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
    if (controller.cron === "30 8 * * *") {
      await curate(env, context);
      return;
    }

    await publishDue(env, context);
  },
} satisfies ExportedHandler<Env>;

async function handleApi(
  request: Request,
  env: Env,
  context: ExecutionContext,
  url: URL,
): Promise<Response> {
  if (url.pathname === "/api/activities" && request.method === "POST") return addActivity(request, env);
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

  const action = url.pathname.match(/^\/api\/candidates\/([^/]+)\/(approve|reject|rewrite-preview)$/);
  if (action && request.method === "POST") {
    const id = decodeURIComponent(action[1] ?? "");
    if (action[2] === "rewrite-preview") return rewritePreview(id, request, env);
    return transition(id, action[2] === "approve" ? "Approved" : "Rejected", env);
  }

  const edit = url.pathname.match(/^\/api\/candidates\/([^/]+)$/);
  if (edit && request.method === "PUT") return editCandidate(decodeURIComponent(edit[1] ?? ""), request, env);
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

async function listCandidates(url: URL, env: Env): Promise<Response> {
  const status = url.searchParams.get("status");
  const query = status
    ? env.DB.prepare("SELECT * FROM candidates WHERE status = ? ORDER BY scheduled_at_utc, created_at_utc DESC LIMIT 200").bind(status)
    : env.DB.prepare("SELECT * FROM candidates ORDER BY scheduled_at_utc, created_at_utc DESC LIMIT 200");
  const rows = await query.all<CandidateRow>();
  return json(rows.results.map(toCandidate));
}

async function summary(env: Env): Promise<Response> {
  const rows = await env.DB.prepare("SELECT status, COUNT(*) AS count FROM candidates GROUP BY status").all<{
    status: CandidateStatus;
    count: number;
  }>();
  const counts = Object.fromEntries(rows.results.map((row) => [row.status, row.count]));
  return json({
    pending: counts.Pending ?? 0,
    approved: counts.Approved ?? 0,
    published: counts.Published ?? 0,
    failed: counts.Failed ?? 0,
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
  await env.DB.batch([
    env.DB.prepare("UPDATE candidates SET status = ?, updated_at_utc = ? WHERE id = ?").bind(target, now, id),
    env.DB.prepare(
      `INSERT INTO approval_history
       (id, candidate_id, previous_status, new_status, channel, actor, created_at_utc)
       VALUES (?, ?, ?, ?, 'PWA', 'owner', ?)`,
    ).bind(crypto.randomUUID(), id, candidate.status, target, now),
  ]);
  return json({ ...candidate, status: target, updatedAtUtc: now });
}

async function editCandidate(id: string, request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ content: string; approve: boolean }>(request);
  const existing = await getCandidate(id, env);
  if (!existing) return json({ error: "not_found" }, 404);
  if (existing.status === "Published" || existing.status === "Rejected") {
    return json({ error: "final_candidate_cannot_be_edited" }, 409);
  }
  if (!body?.content?.trim()) return json({ error: "content_required" }, 400);
  const cleaned = sanitize(body.content);
  if (cleaned.risk === "Sensitive" || cleaned.risk === "Blocked") {
    return json({ error: "sensitive_content", reasons: cleaned.reasons }, 422);
  }

  const status: CandidateStatus = body.approve ? "Approved" : "Pending";
  const now = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE candidates SET content = ?, status = ?, risk = ?, privacy_score = ?, updated_at_utc = ? WHERE id = ?",
  )
    .bind(cleaned.sanitizedContent, status, cleaned.risk, cleaned.privacyScore, now, id)
    .run();
  return json({ ...existing, content: cleaned.sanitizedContent, status, risk: cleaned.risk, privacyScore: cleaned.privacyScore, updatedAtUtc: now });
}

async function mergePreview(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ candidateIds: string[]; style?: string }>(request);
  const ids = [...new Set(body?.candidateIds ?? [])];
  if (ids.length < 2 || ids.length > 4) return json({ error: "select_between_2_and_4_candidates" }, 400);
  const sources = await loadCandidates(ids, env);
  if (sources.length !== ids.length) return json({ error: "candidate_not_found" }, 404);

  const content = await compose(
    env,
    sources.map((source) => source.content),
    "MERGE",
    body?.style ?? "natural",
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
  const cleaned = sanitize(candidate.content);
  if (cleaned.risk === "Sensitive" || cleaned.risk === "Blocked") {
    return json({ error: "sensitive_content", reasons: cleaned.reasons }, 422);
  }
  const saved: Candidate = {
    ...candidate,
    content: cleaned.sanitizedContent,
    status: "Pending",
    risk: cleaned.risk,
    privacyScore: cleaned.privacyScore,
    createdAtUtc: new Date().toISOString(),
    updatedAtUtc: new Date().toISOString(),
  };
  await upsertCandidate(saved, env);
  return json(saved, 201);
}

async function rewritePreview(id: string, request: Request, env: Env): Promise<Response> {
  const source = await getCandidate(id, env);
  if (!source) return json({ error: "not_found" }, 404);
  const body = await readJson<{ style?: string }>(request);
  const now = new Date().toISOString();
  return json({
    ...source,
    id: crypto.randomUUID(),
    content: await compose(env, [source.content], "REWRITE", body?.style ?? "natural"),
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
    "SELECT id, title, content, category, correlation_id FROM activities WHERE processed = 0 ORDER BY created_at_utc LIMIT 200",
  ).all<ActivityRow>();
  if (rows.results.length === 0) return 0;

  const groups = new Map<string, ActivityRow[]>();
  for (const activity of rows.results) {
    const key = activity.category || "Learning";
    groups.set(key, [...(groups.get(key) ?? []), activity]);
  }
  const selected = [...groups.entries()].sort((left, right) => right[1].length - left[1].length).slice(0, MAX_DAILY_POSTS);
  let created = 0;
  for (let index = 0; index < selected.length; index++) {
    const [topic, activities] = selected[index] as [string, ActivityRow[]];
    const cleaned = activities.map((activity) => sanitize(`${activity.title}\n${activity.content}`));
    if (cleaned.some((item) => item.risk === "Sensitive" || item.risk === "Blocked")) continue;
    const now = new Date();
    const candidate: Candidate = {
      id: crypto.randomUUID(),
      topic,
      content: await compose(env, cleaned.map((item) => item.sanitizedContent), "POST_GENERATION"),
      scheduledAtUtc: resolveKstSlotUtc(now, POST_SLOTS[index] ?? "21:00"),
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
    created++;
  }

  const statements = rows.results.map((activity) => env.DB.prepare("UPDATE activities SET processed = 1 WHERE id = ?").bind(activity.id));
  if (statements.length > 0) await env.DB.batch(statements);
  if (created > 0) context.waitUntil(notify(env, `candidate-${kstDate(new Date())}`, "게시 후보가 준비됐습니다", `오늘 확인할 글 ${created}개가 있습니다.`, "/#today"));
  return created;
}

async function publishDue(env: Env, context: ExecutionContext): Promise<number> {
  const rows = await env.DB.prepare(
    "SELECT * FROM candidates WHERE status = 'Approved' AND scheduled_at_utc <= ? ORDER BY scheduled_at_utc",
  )
    .bind(new Date().toISOString())
    .all<CandidateRow>();
  let published = 0;
  for (const row of rows.results) {
    const candidate = toCandidate(row);
    if (!isPublishEligible(candidate)) continue;
    const lockId = `publish:threads:${candidate.id}`;
    const lock = await env.DB.prepare(
      "INSERT OR IGNORE INTO system_events (id, event_type, created_at_utc) VALUES (?, 'PUBLISH_LOCK', ?)",
    )
      .bind(lockId, new Date().toISOString())
      .run();
    if ((lock.meta.changes ?? 0) === 0) continue;

    try {
      const mode = publishMode(env);
      const result = mode === "LIVE" ? await publishThreadsWithRetry(candidate.content, env) : "DRY_RUN";
      await env.DB.prepare(
        "UPDATE candidates SET status = 'Published', last_publish_result = ?, updated_at_utc = ? WHERE id = ?",
      )
        .bind(result, new Date().toISOString(), candidate.id)
        .run();
      context.waitUntil(notify(env, `published-${candidate.id}`, mode === "LIVE" ? "Threads 게시 완료" : "DRY_RUN 완료", candidate.topic, "/#published"));
      published++;
    } catch (error) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM system_events WHERE id = ?").bind(lockId),
        env.DB.prepare(
          "UPDATE candidates SET status = 'Failed', last_publish_result = ?, updated_at_utc = ? WHERE id = ?",
        ).bind(safeError(error), new Date().toISOString(), candidate.id),
      ]);
      context.waitUntil(notify(env, `failed-${candidate.id}-${Date.now()}`, "Threads 게시 실패", candidate.topic, "/#failed"));
    }
  }
  return published;
}

async function compose(env: Env, source: string[], purpose: string, style = "natural"): Promise<string> {
  const fallback = source.map((item) => item.trim()).filter(Boolean).join("\n\n").slice(0, 480);
  const usageDate = kstDate(new Date());
  const usage = await env.DB.prepare("SELECT COUNT(*) AS count FROM ai_usage WHERE usage_date = ?").bind(usageDate).first<{ count: number }>();
  if ((usage?.count ?? 0) >= MAX_AI_CALLS_PER_DAY) return fallback;

  try {
    await env.DB.prepare(
      "INSERT INTO ai_usage (id, usage_date, model, purpose, created_at_utc) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(crypto.randomUUID(), usageDate, env.AI_MODEL, purpose, new Date().toISOString())
      .run();
    const prompt = [
      "다음 근거에만 기반해 한국어 Threads 글을 작성한다.",
      "회사명, 서비스명, 내부 URL, DB/프로시저명, 사람 이름, 수치 성과를 만들거나 노출하지 않는다.",
      "허위·과장·클릭베이트 없이 살짝 관심을 끄는 자연스러운 문체를 사용한다.",
      "500자 이내이며 결과만 출력한다.",
      `작업=${purpose}, 스타일=${style}`,
      ...source.map((item, index) => `[근거 ${index + 1}] ${item}`),
    ].join("\n");
    const output = await env.AI.run(env.AI_MODEL, {
      messages: [{ role: "user", content: prompt }],
      max_tokens: 240,
      temperature: 0.5,
    });
    const response = readAiText(output)?.trim();
    if (!response) return fallback;
    const cleaned = sanitize(response);
    if (cleaned.risk === "Sensitive" || cleaned.risk === "Blocked") return fallback;
    return cleaned.sanitizedContent.slice(0, 500);
  } catch (error) {
    console.warn("Workers AI fallback used", safeError(error));
    return fallback;
  }
}

async function publishThreadsWithRetry(text: string, env: Env): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await publishThreads(text, env);
    } catch (error) {
      const status = error instanceof HttpStatusError ? error.status : 0;
      const transient = status === 0 || status === 408 || status === 429 || status >= 500;
      if (!transient || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2 ** (attempt - 1) * 1000));
    }
  }
}

async function publishThreads(text: string, env: Env): Promise<string> {
  if (!env.THREADS_ACCESS_TOKEN) throw new Error("Threads token is not configured");
  const containerResponse = await fetch("https://graph.threads.net/me/threads", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ media_type: "TEXT", text, access_token: env.THREADS_ACCESS_TOKEN }),
  });
  if (!containerResponse.ok) throw new HttpStatusError(containerResponse.status);
  const container = (await containerResponse.json()) as { id?: string };
  if (!container.id) throw new Error("Threads did not return a container id");
  const publishResponse = await fetch("https://graph.threads.net/me/threads_publish", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ creation_id: container.id, access_token: env.THREADS_ACCESS_TOKEN }),
  });
  if (!publishResponse.ok) throw new HttpStatusError(publishResponse.status);
  const published = (await publishResponse.json()) as { id?: string };
  return published.id ?? "PUBLISHED";
}

async function notify(env: Env, eventId: string, title: string, body: string, url: string): Promise<void> {
  const recorded = await env.DB.prepare(
    "INSERT OR IGNORE INTO system_events (id, event_type, created_at_utc) VALUES (?, 'NOTIFICATION', ?)",
  )
    .bind(`notification:${eventId}`, new Date().toISOString())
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

async function upsertCandidate(candidate: Candidate, env: Env): Promise<void> {
  await env.DB.prepare(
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
    )
    .run();
}

async function getCandidate(id: string, env: Env): Promise<Candidate | null> {
  const row = await env.DB.prepare("SELECT * FROM candidates WHERE id = ?").bind(id).first<CandidateRow>();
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

class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}
