import { sanitize, sha256 } from "./core";
import {
  LOCAL_AI_MODEL_CATALOG,
  isLocalAiMode,
  selectLocalAiModel,
  type InstalledLocalAiModel,
  type LocalAiMode,
  type LocalAiModelMetadata,
} from "./local-ai-catalog";

interface LocalAiEnv {
  DB: D1Database;
  LOCAL_AI_AGENT_KEY?: string;
}

interface AgentModelPayload {
  modelId: string;
  sizeBytes: number;
  modifiedAtUtc?: string | null;
}

interface LocalAiJobRow {
  id: string;
  job_type: string;
  action: string;
  model_id: string;
  prompt: string;
  max_tokens: number;
  temperature: number;
  status: string;
  attempts: number;
  max_attempts: number;
  retryable: number;
  agent_id: string | null;
  lease_token: string | null;
  lease_expires_at_utc: string | null;
  result_text: string | null;
  result_metadata_json: string | null;
  error_code: string | null;
  error_message: string | null;
  created_at_utc: string;
  started_at_utc: string | null;
  completed_at_utc: string | null;
}

export class LocalAiPendingError extends Error {
  constructor(readonly jobId: string) { super("Local AI job queued"); this.name = "LocalAiPendingError"; }
}

export class LocalAiJobFailedError extends Error {
  constructor(readonly code: string, message: string, readonly retryable: boolean) {
    super(message); this.name = "LocalAiJobFailedError";
  }
}

export class LocalAiUnavailableError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "LocalAiUnavailableError"; }
}

const benchmarkPrompts: Record<string, { title: string; action: string; prompt: string }> = {
  hook: { title: "한국어 Threads 첫 문장", action: "KOREAN_HOOK",
    prompt: "한국어 기술 Threads 글의 첫 문장만 3개 제안하세요. 주제: AI 답변을 코드에 반영하기 전에 작은 테스트로 검증하는 습관. 각 문장은 구체적이고 과장 없이 작성하세요." },
  rewrite: { title: "문장 자연스럽게 개선", action: "NATURAL_REWRITE",
    prompt: "아래 문장을 자연스럽고 읽기 쉽게 한 문장으로 개선하세요. 사실을 추가하지 마세요. 문장: 'AI가 코드를 만들어주더라도 결과를 바로 반영하기보다는 테스트를 먼저 실행하고 변경 범위를 확인하는 것이 안정적인 개발에 도움이 된다.'" },
  summary: { title: "개발 기록 요약", action: "DEVELOPMENT_SUMMARY",
    prompt: "다음 기록을 핵심만 살려 2문장으로 요약하세요. 외부 성과를 만들지 마세요. 기록: 구현 전에 기존 코드를 조사하고 Git 변경 상태를 확인했다. 기존 흐름을 유지하며 기능을 추가했고, 단위 테스트와 빌드를 실행했다. 외부 API와 운영 배포는 승인되지 않아 검증하지 않았다." },
  analysis: { title: "기술 내용 분석", action: "TECHNICAL_ANALYSIS",
    prompt: "기존 API를 유지하면서 새 기능을 추가할 때 생기는 장점과 주의점 3가지를 한국어로 간결하게 설명하세요." },
  json: { title: "JSON 지시 이행", action: "STRUCTURED_JSON",
    prompt: '다음 JSON만 출력하세요: {"summary":"테스트 요약","checks":["빌드","회귀"]}. 키나 값 외 설명은 추가하지 마세요.' },
  quality: { title: "읽을 가치 있는 초안", action: "THREADS_DRAFT",
    prompt: "개발자가 실제로 겪을 수 있는 작은 교훈을 주제로, 독자의 관심을 끄는 구체적인 첫 문장과 실용적인 팁을 포함한 한국어 Threads 초안을 300자 이내로 작성하세요. 과장하지 마세요." },
};

export async function routeLocalAiUserApi(request: Request, env: LocalAiEnv, url: URL): Promise<Response | null> {
  if (url.pathname === "/api/local-ai/settings" && request.method === "GET") {
    return getLocalAiSettings(env, url.searchParams.get("agentId") ?? undefined);
  }
  if (url.pathname === "/api/local-ai/settings" && request.method === "PUT") return saveLocalAiSettings(request, env);
  if (url.pathname === "/api/local-ai/jobs" && request.method === "POST") return createUserJob(request, env);
  if (url.pathname === "/api/local-ai/benchmarks/run" && request.method === "POST") return createBenchmarkJob(request, env);
  if (url.pathname === "/api/local-ai/benchmarks" && request.method === "GET") return getBenchmarks(env);

  const jobMatch = url.pathname.match(/^\/api\/local-ai\/jobs\/([^/]+)$/);
  if (jobMatch && request.method === "GET") return getLocalAiJob(decodeURIComponent(jobMatch[1] ?? ""), env);
  const cancelMatch = url.pathname.match(/^\/api\/local-ai\/jobs\/([^/]+)\/cancel$/);
  if (cancelMatch && request.method === "POST") return cancelLocalAiJob(decodeURIComponent(cancelMatch[1] ?? ""), env);
  const metadataMatch = url.pathname.match(/^\/api\/local-ai\/models\/(.+)$/);
  if (metadataMatch && request.method === "PUT") return updateLocalAiMetadata(decodeURIComponent(metadataMatch[1] ?? ""), request, env);
  return null;
}

export async function routeLocalAiAgentApi(request: Request, env: LocalAiEnv, url: URL): Promise<Response> {
  if (request.headers.has("origin")) return json({ error: "browser_agent_requests_not_allowed" }, 403);
  if (!constantTimeEquals(request.headers.get("x-local-ai-agent-key") ?? "", env.LOCAL_AI_AGENT_KEY ?? "")) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!env.LOCAL_AI_AGENT_KEY) return json({ error: "agent_not_configured" }, 503);
  if (url.pathname === "/api/local-ai/agent/poll" && request.method === "POST") return pollAgent(request, env);
  const completeMatch = url.pathname.match(/^\/api\/local-ai\/agent\/jobs\/([^/]+)\/complete$/);
  if (completeMatch && request.method === "POST") return completeAgentJob(decodeURIComponent(completeMatch[1] ?? ""), request, env);
  return json({ error: "not_found" }, 404);
}

export async function localAiGrowthEnabled(env: LocalAiEnv): Promise<boolean> {
  return await readSetting(env, "local_ai_enabled", "false") === "true"
    && await readSetting(env, "local_ai_growth_enabled", "false") === "true";
}

export async function queueGrowthStudioAi(env: LocalAiEnv, action: string, prompt: string, maxTokens: number): Promise<string> {
  const settings = await readSettings(env);
  if (settings.enabled !== "true" || settings.growthEnabled !== "true") {
    throw new LocalAiUnavailableError("local_ai_disabled", "Local AI is disabled");
  }
  const promptKey = await sha256(`${action}:${prompt}`);
  const modelId = await resolveModel(env, settings.mode, settings.selectedModelId, action);
  const job = await enqueueJob(env, { jobType: "GROWTH", action, prompt, maxTokens, modelId, targetAgentId: await readActiveAgentId(env),
    idempotencyKey: `growth:${promptKey}`, cacheKey: promptKey });
  if (job.status === "COMPLETED") {
    const completed = await env.DB.prepare("SELECT result_text FROM local_ai_jobs WHERE id=? AND status='COMPLETED'")
      .bind(job.id).first<{ result_text: string | null }>();
    if (completed?.result_text) return completed.result_text;
    throw new LocalAiJobFailedError("LOCAL_AI_EMPTY_RESULT", "Completed Local AI job did not contain a result.", false);
  }
  if (["FAILED", "CANCELLED", "EXPIRED"].includes(job.status)) {
    const failed = await env.DB.prepare(`SELECT error_code,error_message,retryable FROM local_ai_jobs WHERE id=?`)
      .bind(job.id).first<{ error_code: string | null; error_message: string | null; retryable: number }>();
    throw new LocalAiJobFailedError(failed?.error_code || "LOCAL_AI_JOB_FAILED",
      failed?.error_message || "Local AI job did not complete.", failed?.retryable === 1);
  }
  throw new LocalAiPendingError(job.id);
}

/**
 * Runs a normal SocialAI generation request through the desktop agent's durable queue.
 * The content API retries the original request after polling; the stable idempotency key
 * makes that retry consume the completed result instead of scheduling duplicate inference.
 */
export async function generateWithLocalAiAgent(env: LocalAiEnv, action: string, prompt: string, maxTokens: number,
  ensureQuota: () => Promise<void>, selectedModelId?: string, allowDisabled = false): Promise<string> {
  const settings = await readSettings(env);
  if (!allowDisabled && settings.enabled !== "true") throw new LocalAiUnavailableError("local_ai_disabled", "Local AI is disabled");
  // Connection tests explicitly target the model picked in the test control. Normal
  // SocialAI requests honor the configured QUALITY / SPEED / AUTO / DIRECT policy.
  const modelId = await resolveModel(env, allowDisabled ? "DIRECT" : settings.mode, selectedModelId || settings.selectedModelId, action);
  if (!modelId) throw new LocalAiUnavailableError("local_ai_model_unavailable", "선택한 Local AI 모델이 설치되어 있지 않거나 Agent가 오프라인입니다.");
  const cacheKey = await sha256(`provider:${action}:${modelId}:${prompt}`);
  const idempotencyKey = `provider:${cacheKey}`;
  const existing = await env.DB.prepare(`SELECT id,status,result_text,error_code,error_message,retryable FROM local_ai_jobs
    WHERE idempotency_key=? LIMIT 1`).bind(idempotencyKey).first<Pick<LocalAiJobRow,
      "id" | "status" | "result_text" | "error_code" | "error_message" | "retryable">>();
  if (existing) return localAiJobResult(env, existing, idempotencyKey);

  await ensureQuota();
  const job = await enqueueJob(env, { jobType: "AI_PROVIDER", action, prompt, maxTokens, modelId,
    targetAgentId: await readActiveAgentId(env), idempotencyKey, cacheKey });
  const created = await env.DB.prepare(`SELECT id,status,result_text,error_code,error_message,retryable FROM local_ai_jobs
    WHERE id=? LIMIT 1`).bind(job.id).first<Pick<LocalAiJobRow,
      "id" | "status" | "result_text" | "error_code" | "error_message" | "retryable">>();
  if (!created) throw new LocalAiUnavailableError("local_ai_job_lost", "Local AI 작업을 확인할 수 없습니다.");
  return localAiJobResult(env, created, idempotencyKey);
}

async function localAiJobResult(env: LocalAiEnv,
  job: Pick<LocalAiJobRow, "id" | "status" | "result_text" | "error_code" | "error_message" | "retryable">,
  idempotencyKey: string): Promise<string> {
  if (job.status === "COMPLETED" && job.result_text) return job.result_text;
  if (job.status === "PENDING" || job.status === "RUNNING") throw new LocalAiPendingError(job.id);
  await env.DB.prepare("UPDATE local_ai_jobs SET idempotency_key=NULL,updated_at_utc=? WHERE id=? AND idempotency_key=?")
    .bind(new Date().toISOString(), job.id, idempotencyKey).run();
  throw new LocalAiJobFailedError(job.error_code || "local_ai_job_failed",
    job.error_message || "Local AI 작업이 완료되지 않았습니다.", job.retryable === 1);
}

async function getLocalAiSettings(env: LocalAiEnv, previewAgentId?: string): Promise<Response> {
  const settings = await readSettings(env);
  const agentsResult = await env.DB.prepare(`SELECT a.agent_id,a.display_name,a.last_seen_utc,a.runtime_ready,a.last_error,
    EXISTS(SELECT 1 FROM local_ai_jobs j WHERE j.agent_id=a.agent_id AND j.status='RUNNING') AS busy
    FROM local_ai_agents a
    ORDER BY last_seen_utc DESC`).all<{ agent_id: string; display_name: string; last_seen_utc: string; runtime_ready: number; last_error: string | null; busy: number }>();
  const agents = agentsResult.results;
  const activeAgentId = await readSetting(env, "local_ai_active_agent_id", "");
  const selectedAgentId = previewAgentId && agents.some((item) => item.agent_id === previewAgentId)
    ? previewAgentId
    : activeAgentId && agents.some((item) => item.agent_id === activeAgentId) ? activeAgentId : agents[0]?.agent_id ?? "";
  const agent = agents.find((item) => item.agent_id === selectedAgentId) ?? null;
  const installed = await readInstalledModels(env, selectedAgentId);
  const metadata = await readMetadata(env);
  const models = await mergeInventory(env, metadata, installed);
  const queue = await env.DB.prepare(`SELECT
    SUM(CASE WHEN status='PENDING' THEN 1 ELSE 0 END) pending,
    SUM(CASE WHEN status='RUNNING' THEN 1 ELSE 0 END) running,
    SUM(CASE WHEN status='FAILED' THEN 1 ELSE 0 END) failed
    FROM local_ai_jobs WHERE created_at_utc>=?`).bind(new Date(Date.now() - 7 * 86400000).toISOString())
    .first<{ pending: number | null; running: number | null; failed: number | null }>();
  const lastSeen = agent?.last_seen_utc ? Date.parse(agent.last_seen_utc) : 0;
  return json({ enabled: settings.enabled === "true", growthEnabled: settings.growthEnabled === "true",
    mode: settings.mode, selectedModelId: settings.selectedModelId, activeAgentId: activeAgentId || selectedAgentId,
    selectedAgentId, agents: agents.map((item) => {
      const online = Date.now() - Date.parse(item.last_seen_utc) <= 90_000;
      const runtimeReady = item.runtime_ready === 1;
      return { id: item.agent_id, name: item.display_name, lastSeenUtc: item.last_seen_utc, online, runtimeReady,
        status: !online ? "OFFLINE" : !runtimeReady ? "ERROR" : item.busy ? "BUSY" : "ONLINE", lastError: item.last_error };
    }),
    fallbackEnabled: settings.fallbackEnabled === "true", agentKeyConfigured: Boolean(env.LOCAL_AI_AGENT_KEY),
    agent: agent ? { id: agent.agent_id, name: agent.display_name, lastSeenUtc: agent.last_seen_utc,
      online: Number.isFinite(lastSeen) && Date.now() - lastSeen <= 90_000,
      runtimeReady: agent.runtime_ready === 1,
      status: !Number.isFinite(lastSeen) || Date.now() - lastSeen > 90_000 ? "OFFLINE"
        : agent.runtime_ready !== 1 ? "ERROR" : agent.busy ? "BUSY" : "ONLINE",
      lastError: agent.last_error } : null,
    models, queue: { pending: Number(queue?.pending ?? 0), running: Number(queue?.running ?? 0), failed: Number(queue?.failed ?? 0) } });
}

async function saveLocalAiSettings(request: Request, env: LocalAiEnv): Promise<Response> {
  const body = await readJson(request);
  if (!body || Object.hasOwn(body, "agentKey") || Object.hasOwn(body, "apiKey")) return json({ error: "invalid_settings_or_secret" }, 400);
  const allowed: Record<string, string> = {};
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") return json({ error: "invalid_local_ai_enabled" }, 400);
    allowed.local_ai_enabled = String(body.enabled);
  }
  if (body.growthEnabled !== undefined) {
    if (typeof body.growthEnabled !== "boolean") return json({ error: "invalid_local_ai_growth_enabled" }, 400);
    allowed.local_ai_growth_enabled = String(body.growthEnabled);
  }
  if (body.mode !== undefined) {
    if (!isLocalAiMode(body.mode)) return json({ error: "invalid_local_ai_mode" }, 400);
    allowed.local_ai_mode = body.mode;
  }
  if (body.selectedModelId !== undefined) {
    if (typeof body.selectedModelId !== "string" || body.selectedModelId.length > 200) return json({ error: "invalid_local_ai_model" }, 400);
    allowed.local_ai_selected_model = body.selectedModelId;
  }
  if (body.activeAgentId !== undefined) {
    if (typeof body.activeAgentId !== "string" || !/^[\w.-]{8,80}$/.test(body.activeAgentId)) return json({ error: "invalid_local_ai_agent" }, 400);
    const agent = await env.DB.prepare("SELECT 1 AS found FROM local_ai_agents WHERE agent_id=? LIMIT 1")
      .bind(body.activeAgentId).first<{ found: number }>();
    if (!agent) return json({ error: "local_ai_agent_not_found" }, 404);
    allowed.local_ai_active_agent_id = body.activeAgentId;
  }
  if (body.fallbackEnabled !== undefined) {
    if (typeof body.fallbackEnabled !== "boolean") return json({ error: "invalid_local_ai_fallback" }, 400);
    allowed.local_ai_fallback_enabled = String(body.fallbackEnabled);
  }
  if (!Object.keys(allowed).length) return json({ error: "no_supported_settings" }, 400);
  if (allowed.local_ai_growth_enabled === "true"
    && (allowed.local_ai_enabled ?? await readSetting(env, "local_ai_enabled", "false")) !== "true") {
    return json({ error: "enable_local_ai_first" }, 400);
  }
  if (allowed.local_ai_fallback_enabled === "true"
    && (allowed.local_ai_enabled ?? await readSetting(env, "local_ai_enabled", "false")) !== "true") {
    return json({ error: "enable_local_ai_first" }, 400);
  }
  if (allowed.local_ai_selected_model) {
    const targetAgentId = allowed.local_ai_active_agent_id ?? await readSetting(env, "local_ai_active_agent_id", "");
    const found = targetAgentId
      ? await env.DB.prepare(`SELECT 1 AS found FROM local_ai_agent_models WHERE agent_id=? AND model_id=? LIMIT 1`)
        .bind(targetAgentId, allowed.local_ai_selected_model).first<{ found: number }>()
      : null;
    const metadata = await readMetadata(env);
    const selectedMetadata = metadata.find((item) => item.modelId === allowed.local_ai_selected_model);
    const known = Boolean(selectedMetadata);
    if (!found && !known) return json({ error: "unknown_local_ai_model" }, 400);
    if (selectedMetadata?.generationEnabled === false || /embed|embedding/i.test(allowed.local_ai_selected_model)) {
      return json({ error: "local_ai_embedding_model_not_generatable" }, 400);
    }
  }
  const now = new Date().toISOString();
  await env.DB.batch(Object.entries(allowed).map(([key, value]) => env.DB.prepare(`INSERT INTO system_settings(setting_key,setting_value,updated_at_utc)
    VALUES(?,?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at_utc=excluded.updated_at_utc`).bind(key, value, now)));
  return getLocalAiSettings(env);
}

async function createUserJob(request: Request, env: LocalAiEnv): Promise<Response> {
  const body = await readJson(request);
  if (!body || (body.jobType !== undefined && body.jobType !== "TEST")) return json({ error: "invalid_local_ai_job" }, 400);
  if (await readSetting(env, "local_ai_enabled", "false") !== "true") return json({ error: "local_ai_disabled" }, 409);
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > 20_000) return json({ error: "invalid_local_ai_prompt" }, 400);
  const action = typeof body.action === "string" && /^[A-Z0-9_]{1,80}$/.test(body.action) ? body.action : "LOCAL_AI_TEST";
  const settings = await readSettings(env);
  const selected = typeof body.modelId === "string" ? body.modelId : settings.selectedModelId;
  const installed = await readInstalledModels(env);
  const modelId = selectLocalAiModel("DIRECT", selected, action, await readMetadata(env), installed);
  if (!modelId) return json({ error: "local_ai_agent_or_selected_model_unavailable" }, 503);
  try {
    const job = await enqueueJob(env, { jobType: "TEST", action, prompt, maxTokens: boundedInteger(body.maxTokens, 128, 8, 1000),
      modelId, targetAgentId: await readActiveAgentId(env), idempotencyKey: validIdempotencyKey(body.idempotencyKey) });
    return json({ jobId: job.id, modelId: job.modelId, status: job.status }, 202);
  } catch (error) { return errorResponse(error); }
}

async function createBenchmarkJob(request: Request, env: LocalAiEnv): Promise<Response> {
  const body = await readJson(request);
  if (!body || typeof body.scenario !== "string" || !Object.hasOwn(benchmarkPrompts, body.scenario)) return json({ error: "invalid_benchmark_scenario" }, 400);
  if (await readSetting(env, "local_ai_enabled", "false") !== "true") return json({ error: "local_ai_disabled" }, 409);
  const settings = await readSettings(env); const installed = await readInstalledModels(env);
  const modelId = selectLocalAiModel("DIRECT", settings.selectedModelId, "BENCHMARK", await readMetadata(env), installed);
  if (!modelId) return json({ error: "local_ai_agent_or_selected_model_unavailable" }, 503);
  const scenario = benchmarkPrompts[body.scenario];
  if (!scenario) return json({ error: "invalid_benchmark_scenario" }, 400);
  try {
    const job = await enqueueJob(env, { jobType: "BENCHMARK", action: scenario.action, prompt: scenario.prompt,
      maxTokens: 500, modelId, targetAgentId: await readActiveAgentId(env), idempotencyKey: validIdempotencyKey(body.idempotencyKey) });
    return json({ jobId: job.id, modelId, scenario: body.scenario, title: scenario.title, status: job.status }, 202);
  } catch (error) { return errorResponse(error); }
}

async function enqueueJob(env: LocalAiEnv, input: { jobType: string; action: string; prompt: string; maxTokens: number; modelId: string;
  targetAgentId?: string | null; idempotencyKey?: string; cacheKey?: string }): Promise<{ id: string; modelId: string; status: string }> {
  const safety = sanitize(input.prompt, await blockedTerms(env));
  if (safety.reasons.length) throw new LocalAiUnavailableError("local_ai_privacy_blocked", "민감정보가 포함된 입력은 Local AI로 전송하지 않습니다.");
  const active = await env.DB.prepare(`SELECT COUNT(*) AS count FROM local_ai_jobs WHERE status IN ('PENDING','RUNNING')`)
    .first<{ count: number }>();
  if (Number(active?.count ?? 0) >= 20) throw new LocalAiUnavailableError("local_ai_queue_full", "Local AI 대기 작업이 가득 찼습니다.");
  const id = crypto.randomUUID(); const now = new Date().toISOString();
  try {
    await env.DB.prepare(`INSERT INTO local_ai_jobs(id,job_type,action,model_id,target_agent_id,prompt,max_tokens,temperature,status,attempts,max_attempts,
      available_at_utc,idempotency_key,cache_key,created_at_utc,updated_at_utc)
      VALUES(?,?,?,?,?,?,?,0.4,'PENDING',0,3,?,?,?,?,?)`)
      .bind(id, input.jobType, input.action, input.modelId, input.targetAgentId ?? null, safety.sanitizedContent, input.maxTokens,
        now, input.idempotencyKey ?? null, input.cacheKey ?? null, now, now).run();
  } catch (error) {
    if (input.idempotencyKey) {
      const existing = await env.DB.prepare("SELECT id,model_id,status FROM local_ai_jobs WHERE idempotency_key=?")
        .bind(input.idempotencyKey).first<{ id: string; model_id: string; status: string }>();
      if (existing) return { id: existing.id, modelId: existing.model_id, status: existing.status };
    }
    throw error;
  }
  return { id, modelId: input.modelId, status: "PENDING" };
}

async function getLocalAiJob(id: string, env: LocalAiEnv): Promise<Response> {
  const job = await env.DB.prepare(`SELECT id,job_type,action,model_id,status,attempts,max_attempts,retryable,error_code,error_message,
    result_text,created_at_utc,started_at_utc,completed_at_utc FROM local_ai_jobs WHERE id=?`).bind(id).first<Record<string, unknown>>();
  return job ? json({ jobId: job.id, jobType: job.job_type, action: job.action, modelId: job.model_id,
    status: job.status, attempts: job.attempts, maxAttempts: job.max_attempts, retryable: job.retryable === 1, errorCode: job.error_code,
    errorMessage: job.error_message, result: job.result_text, createdAtUtc: job.created_at_utc,
    startedAtUtc: job.started_at_utc, completedAtUtc: job.completed_at_utc }) : json({ error: "local_ai_job_not_found" }, 404);
}

async function cancelLocalAiJob(id: string, env: LocalAiEnv): Promise<Response> {
  const now = new Date().toISOString();
  const result = await env.DB.prepare(`UPDATE local_ai_jobs SET status='CANCELLED',lease_token=NULL,lease_expires_at_utc=NULL,
    completed_at_utc=?,updated_at_utc=? WHERE id=? AND status IN ('PENDING','RUNNING')`).bind(now, now, id).run();
  if (result.meta.changes !== 1) return json({ error: "local_ai_job_not_cancellable" }, 409);
  return json({ jobId: id, status: "CANCELLED" });
}

async function getBenchmarks(env: LocalAiEnv): Promise<Response> {
  const rows = await env.DB.prepare(`SELECT id,model_id,scenario,cold_start,load_duration_ms,total_duration_ms,output_tokens,
    tokens_per_second,cpu_usage_percent,working_set_bytes,gpu_used,result_status,created_at_utc
    FROM local_ai_benchmarks ORDER BY created_at_utc DESC LIMIT 100`).all<Record<string, unknown>>();
  return json({ items: rows.results });
}

async function updateLocalAiMetadata(modelId: string, request: Request, env: LocalAiEnv): Promise<Response> {
  if (!/^[\w.:/-]{1,200}$/.test(modelId)) return json({ error: "invalid_model_id" }, 400);
  const installed = await env.DB.prepare("SELECT 1 AS found FROM local_ai_agent_models WHERE model_id=? LIMIT 1").bind(modelId).first<{ found: number }>();
  if (!installed) return json({ error: "model_not_discovered" }, 404);
  const body = await readJson(request);
  if (!body || typeof body.displayName !== "string" || !body.displayName.trim() || body.displayName.length > 80
    || typeof body.grade !== "string" || body.grade.length > 32 || typeof body.category !== "string" || body.category.length > 48
    || typeof body.description !== "string" || body.description.length > 500
    || !Array.isArray(body.recommendedTasks) || body.recommendedTasks.length > 12
    || body.recommendedTasks.some((item: unknown) => typeof item !== "string" || item.length > 64)
    || typeof body.caution !== "string" || body.caution.length > 400
    || (body.generationEnabled !== undefined && typeof body.generationEnabled !== "boolean")
    || (body.autoSelect !== undefined && typeof body.autoSelect !== "boolean")) return json({ error: "invalid_model_metadata" }, 400);
  const existing = (await readMetadata(env)).find((item) => item.modelId === modelId);
  const generationEnabled = body.generationEnabled ?? existing?.generationEnabled ?? !/embed|embedding/i.test(modelId);
  const autoSelect = body.autoSelect ?? existing?.autoSelect ?? false;
  if (/embed|embedding/i.test(modelId) && generationEnabled) return json({ error: "embedding_model_cannot_generate" }, 400);
  if (autoSelect && !generationEnabled) return json({ error: "auto_select_requires_generation" }, 400);
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO local_ai_model_metadata(model_id,display_name,grade,category,description,recommended_tasks_json,
    caution,generation_enabled,auto_select,sort_order,updated_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(model_id) DO UPDATE SET display_name=excluded.display_name,grade=excluded.grade,category=excluded.category,
    description=excluded.description,recommended_tasks_json=excluded.recommended_tasks_json,caution=excluded.caution,
    generation_enabled=excluded.generation_enabled,auto_select=excluded.auto_select,updated_at_utc=excluded.updated_at_utc`)
    .bind(modelId, body.displayName.trim(), body.grade, body.category, body.description.trim(), JSON.stringify(body.recommendedTasks),
      body.caution.trim(), generationEnabled ? 1 : 0, autoSelect ? 1 : 0, existing?.sortOrder ?? 1000, now).run();
  return getLocalAiSettings(env);
}

async function pollAgent(request: Request, env: LocalAiEnv): Promise<Response> {
  const body = await readJson(request);
  if (!body || typeof body.agentId !== "string" || !/^[\w.-]{8,80}$/.test(body.agentId)
    || (body.runtimeReady !== undefined && typeof body.runtimeReady !== "boolean")
    || (body.errorCode !== undefined && (typeof body.errorCode !== "string" || !/^[A-Z0-9_]{1,80}$/.test(body.errorCode)))
    || (body.models !== undefined && (!Array.isArray(body.models) || body.models.length > 100))) return json({ error: "invalid_agent_heartbeat" }, 400);
  const agentId = body.agentId; const now = new Date().toISOString();
  const displayName = typeof body.displayName === "string" ? body.displayName.trim().slice(0, 80) || "Local AI Agent" : "Local AI Agent";
  const runtimeReady = body.runtimeReady === true;
  const runtimeError = runtimeReady ? null : (typeof body.errorCode === "string" ? body.errorCode : "OLLAMA_UNAVAILABLE");
  const models = (body.models as AgentModelPayload[] | undefined)?.filter((item) => item && typeof item.modelId === "string"
    && /^[\w.:/-]{1,200}$/.test(item.modelId) && Number.isSafeInteger(item.sizeBytes) && item.sizeBytes >= 0).slice(0, 100);
  const statements = [
    env.DB.prepare(`INSERT INTO local_ai_agents(agent_id,display_name,last_seen_utc,runtime_ready,last_error,created_at_utc,updated_at_utc)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(agent_id) DO UPDATE SET display_name=excluded.display_name,last_seen_utc=excluded.last_seen_utc,
      runtime_ready=excluded.runtime_ready,last_error=excluded.last_error,updated_at_utc=excluded.updated_at_utc`).bind(agentId, displayName, now, runtimeReady ? 1 : 0, runtimeError, now, now),
    env.DB.prepare(`INSERT OR IGNORE INTO system_settings(setting_key,setting_value,updated_at_utc)
      VALUES('local_ai_active_agent_id',?,?)`).bind(agentId, now),
    env.DB.prepare(`UPDATE local_ai_jobs SET status=CASE WHEN attempts>=max_attempts THEN 'FAILED' ELSE 'PENDING' END,
      agent_id=NULL,lease_token=NULL,lease_expires_at_utc=NULL,error_code='AGENT_LEASE_EXPIRED',retryable=1,
      error_message='Agent lease expired; the job was recovered for a bounded retry.',updated_at_utc=?
      WHERE status='RUNNING' AND lease_expires_at_utc<=?`).bind(now, now),
    env.DB.prepare(`UPDATE local_ai_jobs SET status='EXPIRED',error_code='JOB_EXPIRED',
      error_message='Local AI job exceeded its 24-hour queue lifetime.',completed_at_utc=?,updated_at_utc=?
      WHERE status='PENDING' AND created_at_utc<=?`).bind(now, now, new Date(Date.now() - 24 * 60 * 60_000).toISOString()),
  ];
  if (models) {
    statements.push(env.DB.prepare("DELETE FROM local_ai_agent_models WHERE agent_id=?").bind(agentId));
    for (const item of models) statements.push(env.DB.prepare(`INSERT INTO local_ai_agent_models(agent_id,model_id,size_bytes,modified_at_utc,seen_at_utc)
      VALUES(?,?,?,?,?)`).bind(agentId, item.modelId, item.sizeBytes, item.modifiedAtUtc ?? null, now));
  }
  await env.DB.batch(statements);
  if (await readSetting(env, "local_ai_enabled", "false") !== "true") return json({ job: null, enabled: false, pollAfterSeconds: 30 });
  if (!runtimeReady) return json({ job: null, enabled: true, runtimeReady: false, pollAfterSeconds: 30 });
  const leaseToken = crypto.randomUUID(); const leaseExpires = new Date(Date.now() + 20 * 60_000).toISOString();
  const claimed = await env.DB.prepare(`UPDATE local_ai_jobs SET status='RUNNING',attempts=attempts+1,agent_id=?,lease_token=?,
    lease_expires_at_utc=?,started_at_utc=COALESCE(started_at_utc,?),updated_at_utc=?
    WHERE id=(SELECT id FROM local_ai_jobs WHERE status='PENDING' AND available_at_utc<=?
      AND NOT EXISTS(SELECT 1 FROM local_ai_jobs WHERE status='RUNNING')
      AND (target_agent_id IS NULL OR target_agent_id=?)
      AND EXISTS(SELECT 1 FROM local_ai_agent_models WHERE agent_id=? AND model_id=local_ai_jobs.model_id)
      ORDER BY created_at_utc LIMIT 1)
      AND status='PENDING'
    RETURNING id,job_type,action,model_id,prompt,max_tokens,temperature,attempts`)
    .bind(agentId, leaseToken, leaseExpires, now, now, now, agentId, agentId).first<Record<string, unknown>>();
  if (!claimed) return json({ job: null, enabled: true, pollAfterSeconds: 30 });
  return json({ enabled: true, pollAfterSeconds: 1, job: { jobId: claimed.id, jobType: claimed.job_type,
    action: claimed.action, modelId: claimed.model_id, prompt: claimed.prompt, maxTokens: claimed.max_tokens,
    temperature: claimed.temperature, attempt: claimed.attempts, leaseToken, leaseExpiresAtUtc: leaseExpires } });
}

async function completeAgentJob(id: string, request: Request, env: LocalAiEnv): Promise<Response> {
  const body = await readJson(request);
  if (!body || typeof body.agentId !== "string" || typeof body.leaseToken !== "string"
    || (body.status !== "COMPLETED" && body.status !== "FAILED")) return json({ error: "invalid_job_result" }, 400);
  const job = await env.DB.prepare("SELECT * FROM local_ai_jobs WHERE id=? AND status='RUNNING' AND agent_id=? AND lease_token=?")
    .bind(id, body.agentId, body.leaseToken).first<LocalAiJobRow>();
  if (!job) return json({ error: "lease_invalid_or_job_already_finished" }, 409);
  const now = new Date().toISOString(); const metrics = normalizeMetrics(body.metrics);
  let status = body.status as "COMPLETED" | "FAILED"; let resultText: string | null = null;
  let errorCode = typeof body.errorCode === "string" ? body.errorCode.slice(0, 80) : null;
  let errorMessage: string | null = null;
  if (status === "COMPLETED") {
    if (typeof body.result !== "string" || !body.result.trim() || body.result.length > 30_000) return json({ error: "invalid_job_result_text" }, 400);
    const safe = sanitize(body.result, await blockedTerms(env));
    if (safe.reasons.length) { status = "FAILED"; errorCode = "OUTPUT_PRIVACY_BLOCKED"; errorMessage = "Generated output failed the privacy rules."; }
    else resultText = safe.sanitizedContent;
  } else {
    const safe = sanitize(typeof body.errorMessage === "string" ? body.errorMessage : "Local AI job failed.", await blockedTerms(env));
    errorMessage = safe.sanitizedContent.slice(0, 500);
  }
  const retryable = status === "FAILED" && body.retryable === true && job.attempts < job.max_attempts;
  const nextStatus = retryable ? "PENDING" : status;
  const retryAt = new Date(Date.now() + Math.min(60, 5 * job.attempts) * 1000).toISOString();
  const updated = await env.DB.prepare(`UPDATE local_ai_jobs SET status=?,result_text=?,result_metadata_json=?,error_code=?,error_message=?,
    retryable=?,
    agent_id=CASE WHEN ?='PENDING' THEN NULL ELSE agent_id END,lease_token=NULL,lease_expires_at_utc=NULL,
    available_at_utc=CASE WHEN ?='PENDING' THEN ? ELSE available_at_utc END,completed_at_utc=CASE WHEN ?='PENDING' THEN NULL ELSE ? END,
    updated_at_utc=? WHERE id=? AND status='RUNNING' AND agent_id=? AND lease_token=?`)
    .bind(nextStatus, resultText, JSON.stringify(metrics), errorCode, errorMessage, body.retryable === true ? 1 : 0, nextStatus, nextStatus, retryAt,
      nextStatus, now, now, id, body.agentId, body.leaseToken).run();
  if (updated.meta.changes !== 1) return json({ error: "lease_invalid_or_job_already_finished" }, 409);
  if (nextStatus === "COMPLETED" || nextStatus === "FAILED") await recordAiUsage(env, job, nextStatus === "COMPLETED", errorCode, errorMessage, now, metrics);
  if (nextStatus === "COMPLETED" && job.job_type === "BENCHMARK") await recordBenchmark(env, job, metrics, now);
  return json({ accepted: true, jobId: id, status: nextStatus, retryScheduled: retryable });
}

async function recordAiUsage(env: LocalAiEnv, job: LocalAiJobRow, success: boolean, errorCode: string | null,
  errorMessage: string | null, completed: string, metrics: Record<string, number | boolean | null>): Promise<void> {
  await env.DB.prepare(`INSERT OR IGNORE INTO ai_usage(id,usage_date,model,purpose,created_at_utc,requested_at_utc,action,provider,success,error,
    correlation_id,usage_month,requested_provider,actual_provider,duration_ms,started_at_utc,completed_at_utc,reservation_state,error_code,local_ai_job_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'RECORDED',?,?)`)
    .bind(crypto.randomUUID(), kstDate(new Date(completed)), job.model_id, job.action, completed, job.created_at_utc, job.action,
      "LOCAL_AI_AGENT", success ? 1 : 0, errorMessage, job.id, completed.slice(0, 7), "LOCAL_AI_AGENT", "LOCAL_AI_AGENT",
      metrics.totalDurationMs ?? null, job.started_at_utc, completed, errorCode, job.id).run();
}

async function recordBenchmark(env: LocalAiEnv, job: LocalAiJobRow, metrics: Record<string, number | boolean | null>, now: string): Promise<void> {
  await env.DB.prepare(`INSERT OR IGNORE INTO local_ai_benchmarks(id,job_id,model_id,scenario,cold_start,load_duration_ms,total_duration_ms,
    output_tokens,tokens_per_second,cpu_usage_percent,working_set_bytes,gpu_used,result_status,created_at_utc)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(crypto.randomUUID(), job.id, job.model_id, job.action, metrics.coldStart ? 1 : 0, metrics.loadDurationMs ?? null,
      metrics.totalDurationMs ?? 0, metrics.outputTokens ?? null, metrics.tokensPerSecond ?? null,
      metrics.cpuUsagePercent ?? null, metrics.workingSetBytes ?? null,
      metrics.gpuUsed === null || metrics.gpuUsed === undefined ? null : metrics.gpuUsed ? 1 : 0, "MEASURED", now).run();
}

async function readSettings(env: LocalAiEnv): Promise<{ enabled: string; growthEnabled: string; mode: LocalAiMode;
  selectedModelId: string; fallbackEnabled: string }> {
  const [enabled, growthEnabled, rawMode, selectedModelId, fallbackEnabled] = await Promise.all([
    readSetting(env, "local_ai_enabled", "false"), readSetting(env, "local_ai_growth_enabled", "false"),
    readSetting(env, "local_ai_mode", "QUALITY"), readSetting(env, "local_ai_selected_model", "gemma4:31b"),
    readSetting(env, "local_ai_fallback_enabled", "false"),
  ]);
  return { enabled, growthEnabled, mode: isLocalAiMode(rawMode) ? rawMode : "QUALITY", selectedModelId, fallbackEnabled };
}

async function resolveModel(env: LocalAiEnv, mode: LocalAiMode, selectedModelId: string, action: string): Promise<string> {
  const selectedFromDb = await readMetadata(env); const installed = await readInstalledModels(env);
  const measurements = await env.DB.prepare(`SELECT b.model_id,b.tokens_per_second FROM local_ai_benchmarks b JOIN (
    SELECT model_id,MAX(created_at_utc) measured_at FROM local_ai_benchmarks WHERE tokens_per_second IS NOT NULL GROUP BY model_id
  ) latest ON latest.model_id=b.model_id AND latest.measured_at=b.created_at_utc`).all<{ model_id: string; tokens_per_second: number | null }>();
  const modelId = selectLocalAiModel(mode, selectedModelId, action, selectedFromDb, installed,
    measurements.results.map((row) => ({ modelId: row.model_id, tokensPerSecond: row.tokens_per_second })));
  if (!modelId) throw new LocalAiUnavailableError("local_ai_model_unavailable", "선택한 Local AI 모델이 Ollama 설치 목록에서 확인되지 않습니다.");
  return modelId;
}

async function readInstalledModels(env: LocalAiEnv, agentId?: string): Promise<InstalledLocalAiModel[]> {
  const selectedAgentId = agentId ?? await readSetting(env, "local_ai_active_agent_id", "");
  const rows = await env.DB.prepare(`SELECT am.model_id,am.size_bytes,am.modified_at_utc FROM local_ai_agent_models am
    JOIN local_ai_agents a ON a.agent_id=am.agent_id
    WHERE am.agent_id=COALESCE(NULLIF(?,''),(SELECT agent_id FROM local_ai_agents ORDER BY last_seen_utc DESC LIMIT 1))
    ORDER BY am.size_bytes`).bind(selectedAgentId).all<{ model_id: string; size_bytes: number; modified_at_utc: string | null }>();
  return rows.results.map((row) => ({ modelId: row.model_id, sizeBytes: row.size_bytes, modifiedAtUtc: row.modified_at_utc }));
}

/** 활성 Agent가 90초 안에 신호를 보냈고 Ollama가 준비 상태인지. 오프라인이면 작업을 큐에 쌓지 않고 멈추기 위해 사용한다. */
export async function localAiAgentOnline(env: LocalAiEnv): Promise<boolean> {
  const id = await readActiveAgentId(env); if (!id) return false;
  const row = await env.DB.prepare("SELECT last_seen_utc,runtime_ready FROM local_ai_agents WHERE agent_id=?").bind(id).first<{ last_seen_utc: string; runtime_ready: number }>();
  return Boolean(row && row.runtime_ready === 1 && Date.now() - Date.parse(row.last_seen_utc) <= 90_000);
}

async function readActiveAgentId(env: LocalAiEnv): Promise<string | null> {
  const configured = await readSetting(env, "local_ai_active_agent_id", "");
  if (configured) return configured;
  const latest = await env.DB.prepare("SELECT agent_id FROM local_ai_agents ORDER BY last_seen_utc DESC LIMIT 1")
    .first<{ agent_id: string }>();
  return latest?.agent_id ?? null;
}

async function readMetadata(env: LocalAiEnv): Promise<LocalAiModelMetadata[]> {
  const rows = await env.DB.prepare("SELECT * FROM local_ai_model_metadata ORDER BY sort_order,display_name").all<{
    model_id: string; display_name: string; grade: string; category: string; description: string; recommended_tasks_json: string;
    caution: string; generation_enabled: number; auto_select: number; sort_order: number;
  }>();
  if (!rows.results.length) return LOCAL_AI_MODEL_CATALOG;
  return rows.results.map((row) => ({ modelId: row.model_id, displayName: row.display_name, grade: row.grade, category: row.category,
    description: row.description, recommendedTasks: parseArray(row.recommended_tasks_json), caution: row.caution,
    generationEnabled: row.generation_enabled === 1, autoSelect: row.auto_select === 1, sortOrder: row.sort_order }));
}

async function mergeInventory(env: LocalAiEnv, metadata: LocalAiModelMetadata[], installed: InstalledLocalAiModel[]): Promise<Array<Record<string, unknown>>> {
  const items = new Map<string, Record<string, unknown>>();
  for (const model of metadata) items.set(model.modelId, { ...model, installed: false, sizeBytes: 0, modifiedAtUtc: null, benchmark: null });
  for (const model of installed) {
    const known = items.get(model.modelId);
    items.set(model.modelId, { ...(known ?? { modelId: model.modelId, displayName: model.modelId, grade: "미분류", category: "기타",
      description: "Ollama에서 발견된 미등록 모델입니다. 용도를 확인한 뒤 직접 선택할 수 있습니다.", recommendedTasks: [],
      caution: "실측·안전 검증이 없어 자동 선택 대상에서 제외됩니다.", generationEnabled: !/embed|embedding/i.test(model.modelId), autoSelect: false, sortOrder: 1000 }),
      installed: true, sizeBytes: model.sizeBytes, modifiedAtUtc: model.modifiedAtUtc, benchmark: null });
  }
  const latest = await env.DB.prepare(`SELECT b.* FROM local_ai_benchmarks b JOIN (
    SELECT model_id,MAX(created_at_utc) created_at_utc FROM local_ai_benchmarks GROUP BY model_id) latest
    ON latest.model_id=b.model_id AND latest.created_at_utc=b.created_at_utc`).all<Record<string, unknown>>();
  for (const result of latest.results) {
    const model = items.get(String(result.model_id)); if (model) model.benchmark = result;
  }
  return [...items.values()].sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder) || String(a.displayName).localeCompare(String(b.displayName)));
}

async function readSetting(env: LocalAiEnv, key: string, fallback: string): Promise<string> {
  const row = await env.DB.prepare("SELECT setting_value FROM system_settings WHERE setting_key=?").bind(key).first<{ setting_value: string }>();
  return row?.setting_value ?? fallback;
}

async function blockedTerms(env: LocalAiEnv): Promise<string[]> {
  const value = await readSetting(env, "blocked_terms", "[]");
  try { const parsed = JSON.parse(value) as unknown; return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []; }
  catch { return []; }
}

async function readJson(request: Request): Promise<Record<string, any> | null> {
  try { const value: unknown = await request.json(); return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : null; }
  catch { return null; }
}

function normalizeMetrics(value: unknown): Record<string, number | boolean | null> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const bounded = (key: string, max: number): number | null => typeof source[key] === "number" && Number.isFinite(source[key])
    && (source[key] as number) >= 0 && (source[key] as number) <= max ? source[key] as number : null;
  return { loadDurationMs: bounded("loadDurationMs", 900_000), totalDurationMs: bounded("totalDurationMs", 900_000),
    outputTokens: bounded("outputTokens", 200_000), tokensPerSecond: bounded("tokensPerSecond", 100_000),
    cpuUsagePercent: bounded("cpuUsagePercent", 10_000), workingSetBytes: bounded("workingSetBytes", Number.MAX_SAFE_INTEGER),
    gpuUsed: typeof source.gpuUsed === "boolean" ? source.gpuUsed : null,
    coldStart: typeof source.coldStart === "boolean" ? source.coldStart : null };
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value); return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

function validIdempotencyKey(value: unknown): string | undefined {
  return typeof value === "string" && /^[\w:.-]{1,160}$/.test(value) ? value : undefined;
}

function parseArray(value: string): string[] {
  try { const items = JSON.parse(value) as unknown; return Array.isArray(items) ? items.filter((item): item is string => typeof item === "string") : []; }
  catch { return []; }
}

function constantTimeEquals(left: string, right: string): boolean {
  if (!left || !right) return false;
  const a = new TextEncoder().encode(left); const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length; const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return difference === 0;
}

function errorResponse(error: unknown): Response {
  if (error instanceof LocalAiUnavailableError) return json({ error: error.code, message: error.message }, error.code === "local_ai_queue_full" ? 429 : 422);
  return json({ error: "local_ai_job_enqueue_failed" }, 500);
}

function kstDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer" } });
}
