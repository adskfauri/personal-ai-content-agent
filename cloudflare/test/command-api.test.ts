import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
// @ts-expect-error The project typecheck targets Workers; this integration test uses Node 24 built-ins.
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error The project typecheck targets Workers; Node's file system is used only to load test migrations.
import { readFile } from "node:fs/promises";

type SqlResult = { changes: number | bigint };
type SqliteConnection = {
  exec(sql: string): void;
  prepare(sql: string): { get(...values: unknown[]): unknown; all(...values: unknown[]): unknown[]; run(...values: unknown[]): SqlResult };
  close(): void;
};

class SqliteStatement {
  private values: unknown[] = [];
  constructor(private readonly connection: SqliteConnection, private readonly sql: string) {}
  bind(...values: unknown[]): this { this.values = values.map((value) => value === undefined ? null : value); return this; }
  first<T>(): Promise<T | null> { return Promise.resolve((this.connection.prepare(this.sql).get(...this.values) as T | undefined) ?? null); }
  all<T>(): Promise<{ results: T[] }> { return Promise.resolve({ results: this.connection.prepare(this.sql).all(...this.values) as T[] }); }
  // D1 reports sqlite3_total_changes(), which also counts rows written by triggers (node:sqlite's `changes` does not).
  run(): Promise<{ meta: { changes: number } }> {
    const total = () => Number((this.connection.prepare("SELECT total_changes() AS n").get() as { n: number | bigint }).n);
    const before = total(); this.connection.prepare(this.sql).run(...this.values);
    return Promise.resolve({ meta: { changes: total() - before } });
  }
  execute(): void { this.connection.prepare(this.sql).run(...this.values); }
}

class SqliteD1 {
  constructor(private readonly connection: SqliteConnection) {}
  prepare(sql: string): SqliteStatement { return new SqliteStatement(this.connection, sql); }
  async batch(statements: SqliteStatement[]): Promise<unknown[]> {
    this.connection.exec("BEGIN");
    try {
      for (const statement of statements) statement.execute();
      this.connection.exec("COMMIT");
      return statements.map(() => ({ success: true }));
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
  }
}

const migrationFiles = [
  "0001_initial.sql",
  "0002_content_operations.sql",
  "0003_inbox_prompts_auth.sql",
  "0004_collection_defaults.sql",
  "0005_zero_touch_gap_filler.sql",
  "0006_publish_retries.sql",
  "0007_threads_writing_v2.sql",
  "0008_ai_providers.sql",
  "0009_safety_overrides.sql",
  "0010_ai_provider_observability.sql",
  "0010_growth_studio.sql",
  "0012_google_cloud_run_ai.sql",
  "0013_local_ai_agent.sql",
  "0014_disable_cloud_run_provider.sql",
  "0015_local_ai_model_catalog.sql",
  "0016_local_ai_job_agent_target.sql",
  "0020_source_status_detail.sql",
  "0021_candidate_pillar.sql",
  "0022_full_automation.sql",
];

let connection: SqliteConnection;
let env: Record<string, unknown>;
let background: Promise<unknown>[];

beforeEach(async () => {
  connection = new DatabaseSync(":memory:") as SqliteConnection;
  for (const file of migrationFiles) {
    const sql = await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8") as string;
    connection.exec(sql);
  }
  background = [];
  let generation = 0;
  env = {
    DB: new SqliteD1(connection),
    PERSONAL_API_KEY: "test-command-key",
    LOCAL_AI_AGENT_KEY: "agent-secret-for-test",
    AUTH_MODE: "GOOGLE",
    GOOGLE_CLIENT_ID: "configured",
    GOOGLE_CLIENT_SECRET: "configured",
    ADMIN_GOOGLE_EMAIL: "owner@example.test",
    AI_MODEL: "test-model",
    PUBLISH_MODE: "DRY_RUN",
    AI: {
      run: async (_model: string, input: { messages?: Array<{ content?: string }> }) => {
        generation++;
        const prompt = input.messages?.[0]?.content ?? "";
        if (prompt.includes("작업=MERGE")) return { response: "두 구현의 공통점은 복잡한 동작을 작은 경계로 나누면 안전하게 유지할 수 있다는 점이다. 목적에 맞는 인터페이스를 두면 도구가 달라도 같은 핵심 흐름을 재사용할 수 있다." };
        if (prompt.includes("작업=REWRITE")) return { response: "작은 경계를 잘 정하면 복잡한 기능도 안전하게 다시 구성할 수 있다. 실제 변경에서는 핵심 동작을 재사용하고 민감한 입력은 먼저 검사하는 편이 낫다." };
        const split = prompt.match(/정확히 (\d+)개/)?.[1];
        const allPosts = [
          { title: "Cloudflare 요청 격리", content: "Cloudflare Workers는 요청마다 실행 경계를 분리한다. 상태를 공유할 때는 명시적인 저장소를 사용하고, 각 요청이 독립적으로 처리되도록 설계하면 오류가 다른 사용자에게 번지는 일을 줄일 수 있다." },
          { title: "OAuth 상태 검증", content: "OAuth 로그인은 전달받은 코드만 교환해서 끝나지 않는다. 요청마다 state와 nonce를 검증하고 리다이렉트 주소를 고정해야 로그인 응답을 다른 세션에서 재사용하는 위험을 줄일 수 있다." },
          { title: "SQLite 스키마 변경", content: "SQLite 데이터베이스를 운영 중에 바꿀 때는 기존 행을 보존하는 추가 마이그레이션이 중요하다. 새 컬럼과 인덱스를 단계적으로 적용하면 배포 도중 데이터 구조가 갑자기 바뀌는 일을 피할 수 있다." },
          { title: "자동화 경계 설계", content: "자동화는 모든 입력을 바로 실행하지 않고 검증과 실행을 나누면 안정적이다. 입력을 정규화한 다음 권한과 안전 조건을 확인하고 결과를 기록하면 재시도와 복구도 쉬워진다." },
        ];
        if (prompt.includes("추가 사례")) return { response: JSON.stringify({ posts: [allPosts[3]] }) };
        return { response: JSON.stringify({ posts: allPosts.slice(0, split ? Number(split) : 1) }) };
      },
    },
  };
});

afterEach(() => { vi.restoreAllMocks(); connection.close(); });

async function call(body: Record<string, unknown>, apiKey = "test-command-key"): Promise<Response> {
  const request = new Request("https://agent.example/api/commands", {
    method: "POST",
    headers: { "content-type": "application/json", ...(apiKey ? { "X-SocialAI-Key": apiKey } : {}) },
    body: JSON.stringify(body),
  });
  const context = { waitUntil: (promise: Promise<unknown>) => { background.push(promise); } };
  return worker.fetch(request, env as never, context as never);
}

async function apiRequest(path: string, method = "GET", body?: Record<string, unknown>): Promise<Response> {
  const request = new Request(`https://agent.example${path}`, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), "X-SocialAI-Key": "test-command-key" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return worker.fetch(request, env as never, { waitUntil: (promise: Promise<unknown>) => { background.push(promise); } } as never);
}

async function bodyOf(response: Response): Promise<Record<string, any>> { return response.json() as Promise<Record<string, any>>; }

const source = "이번 작업에서는 대화에서 필요한 핵심 정보만 분리해 공통 API로 전달했다. 각 요청은 먼저 입력 형식과 안전 조건을 확인하고, 그 다음에 기존 예약과 게시 흐름을 재사용한다. 이렇게 경계를 나누면 여러 클라이언트가 같은 동작을 공유하면서도 오류 원인을 쉽게 추적할 수 있다.";

describe("shared Command API integration", () => {
  it("stores edited prompt text as a draft while keeping the active prompt unchanged", async () => {
    env.AUTH_MODE = "LEGACY";
    const content = "수정한 Prompt 초안은 설정 화면을 다시 열어도 계속 보여야 하며 운영 버전은 별도 적용 전까지 유지한다.";
    const saved = await apiRequest("/api/prompts", "POST", { promptKey: "THREADS_WRITE", content });
    expect(saved.status).toBe(201);
    const draft = await bodyOf(saved);
    expect(draft).toMatchObject({ promptKey: "THREADS_WRITE", content, status: "Draft" });

    const listed = await bodyOf(await apiRequest("/api/prompts"));
    const writePrompts = listed.items.filter((item: { prompt_key: string }) => item.prompt_key === "THREADS_WRITE");
    expect(writePrompts[0]).toMatchObject({ version: draft.version, content, status: "Draft" });
    expect(writePrompts.find((item: { status: string }) => item.status === "Active")).toBeDefined();
  });

  it("authenticates the adapter key even when Google OAuth is enabled", async () => {
    const denied = await call({ intent: "GET_STATUS" }, "wrong-key");
    expect(denied.status).toBe(401);
    const accepted = await call({ intent: "GET_STATUS" });
    expect(accepted.status).toBe(200);
    expect(await bodyOf(accepted)).toMatchObject({ intent: "GET_STATUS", ok: true });
  });

  it("retires legacy Cloud Run selection to Cloudflare and hides its settings", async () => {
    env.AUTH_MODE = "LEGACY";
    for (const [key, value] of Object.entries({ ai_provider: "GOOGLE_CLOUD_RUN", ai_model: "gemma-4-e2b",
      google_cloud_run_gemma_endpoint: "https://unused.a.run.app", google_cloud_run_daily_request_limit: "10" })) {
      connection.prepare(`INSERT INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES(?,?,?)
        ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at_utc=excluded.updated_at_utc`)
        .run(key, value, new Date().toISOString());
    }
    const settings = await bodyOf(await apiRequest("/api/settings"));
    expect(settings).toMatchObject({ aiProvider: "CLOUDFLARE_WORKERS_AI", aiModel: "test-model" });
    expect(settings.googleCloudRunGemmaEndpoint).toBeUndefined();
    expect(settings.google_cloud_run_daily_request_limit).toBeUndefined();

    const first = await call({ intent: "REGISTER_CANDIDATE", sourceType: "Codex", source: `${source} legacy-cloudrun` });
    expect(first.status).toBe(201);
    const usage = connection.prepare("SELECT provider,model,success,requested_provider FROM ai_usage ORDER BY created_at_utc DESC LIMIT 1")
      .get() as Record<string, unknown>;
    expect(usage).toMatchObject({ provider: "CLOUDFLARE_WORKERS_AI", model: "test-model", success: 1,
      requested_provider: "CLOUDFLARE_WORKERS_AI" });
    expect(await apiRequest("/api/settings", "PUT", { aiProvider: "GOOGLE_CLOUD_RUN" })).toMatchObject({ status: 400 });
  });

  it("registers, schedules, lists, cancels and skips a candidate through one endpoint", async () => {
    const registered = await call({ intent: "REGISTER_CANDIDATE", sourceType: "Codex", source });
    expect(registered.status).toBe(201);
    const draft = await bodyOf(registered);
    const candidateId = draft.candidates[0].candidateId as string;
    expect(draft.candidates[0]).toMatchObject({ status: "Pending", risk: "SAFE" });

    let scheduledAt = new Date(Date.now() + 2 * 3600000).toISOString();
    const scheduled = await call({ intent: "SCHEDULE_POST", candidateId, scheduledAt });
    expect(scheduled.status).toBe(200);
    expect((await bodyOf(scheduled)).candidate.status).toBe("Approved");

    scheduledAt = new Date(Date.now() + 3 * 3600000).toISOString();
    const rescheduled = await call({ intent: "SCHEDULE_POST", sourceType: "Codex", source, scheduledAt });
    expect(rescheduled.status).toBe(200);
    expect((await bodyOf(rescheduled)).candidate.status).toBe("Approved");

    const scheduleDate = new Date(Date.parse(scheduledAt) + 9 * 3600000).toISOString().slice(0, 10);
    const listed = await call({ intent: "GET_SCHEDULE", dateKst: scheduleDate });
    expect((await bodyOf(listed)).items).toHaveLength(1);

    const scheduledTimeKst = new Date(Date.parse(scheduledAt) + 9 * 3600000).toISOString().slice(11, 16);
    const cancelled = await call({ intent: "CANCEL_POST", dateKst: scheduleDate, timeKst: scheduledTimeKst });
    expect((await bodyOf(cancelled)).results[0]).toMatchObject({ ok: true, status: "Pending" });
    const skipped = await call({ intent: "SKIP_CONTENT", candidateId });
    expect((await bodyOf(skipped)).results[0]).toMatchObject({ ok: true, status: "Rejected" });
  });

  it("creates the requested number of split candidates and smart-schedules eligible content", async () => {
    const split = await call({ intent: "SPLIT_CONTENT", sourceType: "ChatGPT", source, count: 3 });
    const splitBody = await bodyOf(split);
    expect(split.status).toBe(201);
    expect(splitBody.candidates).toHaveLength(3);

    const duplicate = await call({ intent: "AUTO_SCHEDULE", sourceType: "Codex", source });
    const duplicateBody = await bodyOf(duplicate);
    expect(duplicateBody.scheduledCount).toBe(0);
    expect(duplicateBody.unscheduled[0].reason).toBe("duplicate_candidate");

    const automatic = await call({ intent: "AUTO_SCHEDULE", sourceType: "Codex", source: `${source} 추가 사례` });
    const automaticBody = await bodyOf(automatic);
    expect(automatic.status).toBe(200);
    expect(automaticBody.scheduledCount, JSON.stringify(automaticBody)).toBe(1);
    expect(automaticBody.candidates[0].status).toBe("Approved");
  });

  it("schedules split candidates at the requested interval", async () => {
    const response = await call({ intent: "AUTO_SCHEDULE", sourceType: "ChatGPT", source: `${source} interval case`, count: 3, intervalMinutes: 30 });
    const result = await bodyOf(response);
    expect(response.status).toBe(200);
    expect(result.scheduledCount).toBe(3);
    expect(result.intervalMinutes).toBe(30);
    const times = result.candidates.map((candidate: { scheduledAtKst: string }) => Date.parse(`${candidate.scheduledAtKst}:00+09:00`)).sort((a: number, b: number) => a - b);
    expect(times[1] - times[0]).toBe(30 * 60000);
    expect(times[2] - times[1]).toBe(30 * 60000);
    const rows = connection.prepare("SELECT COUNT(*) count FROM schedule_reservations WHERE candidate_id IN (?, ?, ?)")
      .get(...result.candidates.map((candidate: { candidateId: string }) => candidate.candidateId)) as { count: number };
    expect(rows.count).toBe(3);
  });

  it("blocks configured private names before calling AI and returns no source text", async () => {
    await (env.DB as SqliteD1).prepare(`INSERT INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES('blocked_terms','["PrivateProjectName"]',?)`)
      .bind(new Date().toISOString()).run();
    let aiCalls = 0;
    (env.AI as { run: () => Promise<unknown> }).run = async () => { aiCalls++; return { response: "unexpected" }; };
    const response = await call({ intent: "REGISTER_CANDIDATE", sourceType: "ChatGPT", source: `${source} PrivateProjectName` });
    const result = await bodyOf(response);
    expect(response.status).toBe(422);
    expect(result).toMatchObject({ error: "source_privacy_requires_review", risk: "BLOCK" });
    expect(JSON.stringify(result)).not.toContain("PrivateProjectName");
    expect(aiCalls).toBe(0);
  });

  it("masks CHECK-level identifiers before sending source text to AI", async () => {
    let receivedPrompt = "";
    const ai = env.AI as { run: (model: string, input: { messages?: Array<{ content?: string }> }) => Promise<unknown> };
    const originalRun = ai.run;
    ai.run = async (model, input) => {
      receivedPrompt = input.messages?.[0]?.content ?? "";
      return originalRun(model, input);
    };
    const response = await call({ intent: "REGISTER_CANDIDATE", sourceType: "ChatGPT", source: `${source} 연락처 owner@example.test` });
    const result = await bodyOf(response);
    expect(response.status).toBe(201);
    expect(result.candidates[0].risk).toBe("CHECK");
    expect(receivedPrompt).toContain("[EMAIL]");
    expect(receivedPrompt).not.toContain("owner@example.test");
  });

  it("merges candidates and regenerates without treating an AI rewrite as a user style edit", async () => {
    const first = await bodyOf(await call({ intent: "REGISTER_CANDIDATE", sourceType: "Codex", source }));
    const second = await bodyOf(await call({ intent: "REGISTER_CANDIDATE", sourceType: "ChatGPT", source: `${source} OAuth` }));
    const merge = await call({ intent: "MERGE_CONTENT", candidateIds: [first.candidates[0].candidateId, second.candidates[0].candidateId] });
    expect(merge.status).toBe(201);
    const merged = await bodyOf(merge);
    expect(merged.candidate.generationType).toBe("Merged");

    const rewrite = await call({ intent: "REGENERATE_CONTENT", candidateId: first.candidates[0].candidateId, instruction: "첫 문장을 분명하게" });
    expect(rewrite.status).toBe(200);
    expect((await bodyOf(rewrite)).learnedStyle).toBe(false);
    const edits = connection.prepare("SELECT COUNT(*) count FROM style_edits").get() as { count: number };
    expect(edits.count).toBe(0);
  });

  it("honors pause and resume and reports the runtime mode for an immediate publish request", async () => {
    const paused = await call({ intent: "PAUSE_AUTOMATION" });
    expect((await bodyOf(paused)).emergencyStopped).toBe(true);
    const blocked = await call({ intent: "PUBLISH_NOW", sourceType: "Codex", source });
    expect(blocked.status).toBe(409);
    expect((await bodyOf(blocked)).error).toBe("automation_paused_today");

    const resumed = await call({ intent: "RESUME_AUTOMATION" });
    expect((await bodyOf(resumed)).emergencyStopped).toBe(false);
    const published = await call({ intent: "PUBLISH_NOW", sourceType: "Codex", source: `${source} immediate` });
    expect(published.status).toBe(200);
    expect(await bodyOf(published)).toMatchObject({ ok: true, publishMode: "DRY_RUN", result: { state: "DryRunSimulated" } });
    await Promise.all(background);
  });

  it("records bounded retries and reschedules known Threads rate-limit failures", async () => {
    const originalFetch = globalThis.fetch;
    const requestKinds: string[] = [];
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      requestKinds.push(url.endsWith("threads_publish") ? "publish" : "create");
      return url.endsWith("threads_publish")
        ? new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 })
        : new Response(JSON.stringify({ id: "test-container" }), { status: 200 });
    };
    try {
      env.PUBLISH_MODE = "LIVE";
      env.THREADS_ACCESS_TOKEN = "test-only-token";
      const response = await call({ intent: "PUBLISH_NOW", sourceType: "Codex", source: `${source} retry case` });
      const result = await bodyOf(response);
      expect(response.status).toBe(200);
      expect(result.result.state).toBe("RetryScheduled");
      expect(requestKinds.filter((kind) => kind === "publish")).toHaveLength(3);
      const attemptById = connection.prepare("SELECT state,retry_count FROM publication_attempts WHERE id=?")
        .get(result.result.attemptId) as { state: string; retry_count: number };
      expect(attemptById).toMatchObject({ state: "RetryScheduled", retry_count: 2 });
      const candidate = connection.prepare("SELECT status,publication_state,scheduled_at_utc FROM candidates WHERE last_publish_attempt_id=?")
        .get(result.result.attemptId) as { status: string; publication_state: string; scheduled_at_utc: string };
      expect(candidate.status).toBe("Approved");
      expect(candidate.publication_state).toBe("RetryWaiting");
      expect(Date.parse(candidate.scheduled_at_utc)).toBeGreaterThan(Date.now());
      await Promise.all(background);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("opt-in Local AI Agent queue", () => {
  it("keeps the feature disabled by default and never returns the Agent Secret", async () => {
    env.AUTH_MODE = "LEGACY";
    const response = await apiRequest("/api/local-ai/settings");
    expect(response.status).toBe(200);
    const body = await bodyOf(response);
    expect(body).toMatchObject({ enabled: false, growthEnabled: false, agentKeyConfigured: true, fallbackEnabled: false });
    expect(JSON.stringify(body)).not.toContain("agent-secret-for-test");
  });

  it("rejects unauthenticated and browser-origin Agent requests", async () => {
    const unauthenticated = await worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agentId: "test-agent-001" }),
    }), env as never, { waitUntil: () => undefined } as never);
    expect(unauthenticated.status).toBe(401);
    const browser = await worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { origin: "https://attacker.example", "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId: "test-agent-001" }),
    }), env as never, { waitUntil: () => undefined } as never);
    expect(browser.status).toBe(403);
  });

  it("keeps queued work pending and reports degraded status when the Agent cannot reach Ollama", async () => {
    env.AUTH_MODE = "LEGACY";
    await apiRequest("/api/local-ai/settings", "PUT", { enabled: true, mode: "DIRECT", selectedModelId: "gemma4:26b" });
    const poll = await worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId: "offline-agent-001", runtimeReady: false, errorCode: "OLLAMA_UNAVAILABLE",
        models: [{ modelId: "gemma4:26b", sizeBytes: 1000 }] }),
    }), env as never, { waitUntil: () => undefined } as never);
    expect(await bodyOf(poll)).toMatchObject({ job: null, runtimeReady: false });
    const queuedResponse = await apiRequest("/api/local-ai/jobs", "POST", { action: "LOCAL_AI_TEST", modelId: "gemma4:26b", prompt: "mock only" });
    const queued = await bodyOf(queuedResponse);
    expect(await bodyOf(await apiRequest(`/api/local-ai/jobs/${queued.jobId}`))).toMatchObject({ status: "PENDING" });
    expect(await bodyOf(await apiRequest("/api/local-ai/settings"))).toMatchObject({
      agent: { online: true, runtimeReady: false, lastError: "OLLAMA_UNAVAILABLE" },
    });
  });

  it("discovers models, leases one job once, stores result and usage, and rejects duplicate completion", async () => {
    env.AUTH_MODE = "LEGACY";
    await apiRequest("/api/local-ai/settings", "PUT", { enabled: true, mode: "DIRECT", selectedModelId: "gemma4:26b" });
    const agentId = "test-agent-001";
    const inventory = { agentId, displayName: "Mock Agent", runtimeReady: true, models: [
      { modelId: "gemma4:26b", sizeBytes: 18_000_000_000, modifiedAtUtc: new Date().toISOString() },
      { modelId: "nomic-embed-text:latest", sizeBytes: 274_000_000 },
    ] };
    const poll = async () => worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" }, body: JSON.stringify(inventory),
    }), env as never, { waitUntil: () => undefined } as never);
    expect((await poll()).status).toBe(200);
    const settings = await bodyOf(await apiRequest("/api/local-ai/settings"));
    expect(settings.models.find((model: any) => model.modelId === "gemma4:26b")).toMatchObject({ installed: true, grade: "고급" });
    expect(settings.models.find((model: any) => model.modelId === "nomic-embed-text:latest")).toMatchObject({ generationEnabled: false, installed: true });

    const queuedResponse = await apiRequest("/api/local-ai/jobs", "POST", { jobType: "TEST", action: "LOCAL_AI_TEST",
      modelId: "gemma4:26b", prompt: "안전한 한국어 테스트 프롬프트", idempotencyKey: "test-job-one" });
    expect(queuedResponse.status).toBe(202);
    const queued = await bodyOf(queuedResponse);
    const claimedResponse = await poll();
    const claimed = await bodyOf(claimedResponse);
    expect(claimed.job).toMatchObject({ jobId: queued.jobId, modelId: "gemma4:26b", jobType: "TEST" });
    expect((await bodyOf(await poll())).job).toBeNull();
    const competingAgent = await worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId: "competing-agent-01", runtimeReady: true, models: [{ modelId: "gemma4:26b", sizeBytes: 1000 }] }),
    }), env as never, { waitUntil: () => undefined } as never);
    expect((await bodyOf(competingAgent)).job).toBeNull();

    const completionRequest = () => worker.fetch(new Request(`https://agent.example/api/local-ai/agent/jobs/${queued.jobId}/complete`, {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId, leaseToken: claimed.job.leaseToken, status: "COMPLETED", result: "AI 테스트 응답입니다.",
        metrics: { loadDurationMs: 50, totalDurationMs: 1000, outputTokens: 20, tokensPerSecond: 20, gpuUsed: false } }),
    }), env as never, { waitUntil: () => undefined } as never);
    expect((await completionRequest()).status).toBe(200);
    expect((await completionRequest()).status).toBe(409);
    const stored = await bodyOf(await apiRequest(`/api/local-ai/jobs/${queued.jobId}`));
    expect(stored).toMatchObject({ status: "COMPLETED", result: "AI 테스트 응답입니다." });
    const usage = connection.prepare("SELECT provider,model,success,local_ai_job_id FROM ai_usage WHERE local_ai_job_id=?").get(queued.jobId);
    expect(usage).toMatchObject({ provider: "LOCAL_AI_AGENT", model: "gemma4:26b", success: 1, local_ai_job_id: queued.jobId });
  });

  it("lets the dashboard manage installed generation and auto-selection eligibility without enabling embeddings", async () => {
    env.AUTH_MODE = "LEGACY";
    await worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId: "metadata-agent-001", runtimeReady: true, models: [
        { modelId: "gemma4:26b", sizeBytes: 18_000_000_000 }, { modelId: "nomic-embed-text:latest", sizeBytes: 274_000_000 },
      ] }),
    }), env as never, { waitUntil: () => undefined } as never);
    const editable = await apiRequest("/api/local-ai/models/gemma4%3A26b", "PUT", { displayName: "Gemma 글쓰기",
      grade: "고급", category: "글쓰기", description: "테스트용 표시", caution: "속도는 별도 측정", recommendedTasks: ["CONTENT_GENERATION"],
      generationEnabled: true, autoSelect: true });
    expect(editable.status).toBe(200);
    expect((await bodyOf(editable)).models.find((model: any) => model.modelId === "gemma4:26b"))
      .toMatchObject({ displayName: "Gemma 글쓰기", generationEnabled: true, autoSelect: true });
    const unsafe = await apiRequest("/api/local-ai/models/nomic-embed-text%3Alatest", "PUT", { displayName: "Embedding",
      grade: "전용", category: "임베딩", description: "검색 전용", caution: "생성 불가", recommendedTasks: ["EMBEDDING"],
      generationEnabled: true, autoSelect: true });
    expect(unsafe.status).toBe(400);
    expect(await bodyOf(unsafe)).toMatchObject({ error: "embedding_model_cannot_generate" });
    const invalidDefault = await apiRequest("/api/local-ai/settings", "PUT", { selectedModelId: "nomic-embed-text:latest" });
    expect(invalidDefault.status).toBe(400);
    expect(await bodyOf(invalidDefault)).toMatchObject({ error: "local_ai_embedding_model_not_generatable" });
  });

  it("keeps model inventory and queue leases scoped to the explicitly selected Agent", async () => {
    env.AUTH_MODE = "LEGACY";
    const inventories = [
      { agentId: "agent-first-0001", displayName: "First PC", runtimeReady: true, models: [{ modelId: "gemma4:26b", sizeBytes: 18_000 }] },
      { agentId: "agent-second-01", displayName: "Second PC", runtimeReady: true, models: [{ modelId: "llama3.1:8b", sizeBytes: 4_900 }] },
    ];
    const poll = (inventory: typeof inventories[number]) => worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify(inventory),
    }), env as never, { waitUntil: () => undefined } as never);
    await poll(inventories[0]!);
    await poll(inventories[1]!);
    await apiRequest("/api/local-ai/settings", "PUT", { enabled: true, mode: "DIRECT", selectedModelId: "gemma4:26b" });

    const firstJob = await bodyOf(await apiRequest("/api/local-ai/jobs", "POST", { modelId: "gemma4:26b", prompt: "first agent only" }));
    const wrongAgentClaim = await bodyOf(await poll(inventories[1]!));
    expect(wrongAgentClaim).toMatchObject({ job: null });
    const firstClaim = await bodyOf(await poll(inventories[0]!));
    expect(firstClaim.job).toMatchObject({ jobId: firstJob.jobId, modelId: "gemma4:26b" });
    await worker.fetch(new Request(`https://agent.example/api/local-ai/agent/jobs/${firstJob.jobId}/complete`, {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId: inventories[0]!.agentId, leaseToken: firstClaim.job.leaseToken,
        status: "COMPLETED", result: "완료", metrics: {} }),
    }), env as never, { waitUntil: () => undefined } as never);

    const switched = await bodyOf(await apiRequest("/api/local-ai/settings", "PUT", {
      activeAgentId: inventories[1]!.agentId, selectedModelId: "llama3.1:8b",
    }));
    expect(switched).toMatchObject({ activeAgentId: inventories[1]!.agentId, selectedAgentId: inventories[1]!.agentId });
    expect(switched.models.find((model: any) => model.modelId === "llama3.1:8b")).toMatchObject({ installed: true });
    const secondJob = await bodyOf(await apiRequest("/api/local-ai/jobs", "POST", { modelId: "llama3.1:8b", prompt: "second agent only" }));
    expect((await bodyOf(await poll(inventories[0]!))).job).toBeNull();
    expect((await bodyOf(await poll(inventories[1]!))).job).toMatchObject({ jobId: secondJob.jobId, modelId: "llama3.1:8b" });
  });

  it("does not let the Cloudflare Worker call the Ollama loopback endpoint directly", async () => {
    const sources = await Promise.all(["index.ts", "local-ai.ts", "ai-provider.ts"].map(async (file) =>
      await readFile(new URL(`../src/${file}`, import.meta.url), "utf8") as string));
    const literalInternalFetch = /fetch\s*\(\s*[`'\"]https?:\/\/(?:localhost|127\.0\.0\.1|10\.|192\.168\.)/i;
    expect(sources.join("\n")).not.toMatch(literalInternalFetch);
    expect(sources.join("\n")).not.toMatch(/fetch\s*\(\s*[`'\"]http:\/\/[^`'\"]*:11434/i);
  });

  it("runs the normal Inbox content preview through the selected Local AI model and resumes without duplicate inference", async () => {
    env.AUTH_MODE = "LEGACY";
    const inventory = { agentId: "provider-agent-001", displayName: "Mock Provider Agent", runtimeReady: true,
      models: [{ modelId: "gemma4:26b", sizeBytes: 18_000_000_000 }, { modelId: "llama3.1:8b", sizeBytes: 4_900_000_000 }] };
    const poll = async () => worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify(inventory),
    }), env as never, { waitUntil: () => undefined } as never);
    await poll();
    await apiRequest("/api/local-ai/settings", "PUT", { enabled: true, mode: "QUALITY", selectedModelId: "llama3.1:8b" });
    await apiRequest("/api/settings", "PUT", { aiProvider: "LOCAL_AI_AGENT", aiModel: "llama3.1:8b" });

    const inputResponse = await apiRequest("/api/content-inputs", "POST", { sourceType: "Codex", content: source });
    const inputId = (await bodyOf(inputResponse)).id as string;
    const generate = () => apiRequest(`/api/content-inputs/${inputId}/generate`, "POST", { confirm: true, mode: "Threads" });
    const pendingResponse = await generate();
    expect(pendingResponse.status).toBe(202);
    const pending = await bodyOf(pendingResponse);
    const claim = await bodyOf(await poll());
    expect(claim.job).toMatchObject({ jobId: pending.jobId, modelId: "gemma4:26b", jobType: "AI_PROVIDER" });
    const result = JSON.stringify({ posts: [{ title: "작은 검증의 힘",
      content: "AI가 만든 코드는 바로 반영하기보다 작은 테스트로 먼저 검증하는 편이 안전합니다. 실패 지점을 좁히면 수정과 회귀 확인도 훨씬 수월해집니다." }] });
    const completion = await worker.fetch(new Request(`https://agent.example/api/local-ai/agent/jobs/${pending.jobId}/complete`, {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId: inventory.agentId, leaseToken: claim.job.leaseToken, status: "COMPLETED", result,
        metrics: { totalDurationMs: 1400, outputTokens: 40, tokensPerSecond: 28 } }),
    }), env as never, { waitUntil: () => undefined } as never);
    expect(completion.status).toBe(200);

    const resumed = await generate();
    expect(resumed.status).toBe(200);
    const preview = await bodyOf(resumed);
    expect(preview.posts[0]).toMatchObject({ title: "작은 검증의 힘" });
    const save = await apiRequest(`/api/content-inputs/${inputId}/candidates`, "POST", { posts: preview.posts });
    expect(save.status).toBe(201);
    expect(connection.prepare("SELECT COUNT(*) AS count FROM local_ai_jobs WHERE job_type='AI_PROVIDER'").get()).toMatchObject({ count: 1 });
    expect(connection.prepare("SELECT provider,model,success,requested_provider FROM ai_usage WHERE local_ai_job_id=?").get(pending.jobId))
      .toMatchObject({ provider: "LOCAL_AI_AGENT", model: "gemma4:26b", success: 1, requested_provider: "LOCAL_AI_AGENT" });
  });

  it("resumes a Growth Studio request from its completed async job without a second inference", async () => {
    env.AUTH_MODE = "LEGACY";
    await apiRequest("/api/growth/settings", "PUT", { enabled: true });
    await apiRequest("/api/local-ai/settings", "PUT", { enabled: true, growthEnabled: true, mode: "AUTO", selectedModelId: "gemma4:26b" });
    const inventory = { agentId: "growth-agent-001", displayName: "Mock Agent", runtimeReady: true, models: [
      { modelId: "gemma4:26b", sizeBytes: 18_000_000_000 }, { modelId: "qwen3.5:35b-a3b", sizeBytes: 22_000_000_000 },
    ] };
    const poll = async () => worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" }, body: JSON.stringify(inventory),
    }), env as never, { waitUntil: () => undefined } as never);
    await poll();
    const growthRequest = () => apiRequest("/api/growth/analytics/strategy", "POST", {});
    const queuedResponse = await growthRequest();
    expect(queuedResponse.status).toBe(202);
    const queued = await bodyOf(queuedResponse);
    const claim = await bodyOf(await poll());
    expect(claim.job).toMatchObject({ jobId: queued.jobId, modelId: "qwen3.5:35b-a3b", jobType: "GROWTH" });
    await worker.fetch(new Request(`https://agent.example/api/local-ai/agent/jobs/${queued.jobId}/complete`, {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId: inventory.agentId, leaseToken: claim.job.leaseToken, status: "COMPLETED",
        result: JSON.stringify({ summary: "실측 지표를 기준으로 작은 실험을 이어가면 좋겠습니다.", observations: [], nextExperiments: [], cautions: [] }),
        metrics: { totalDurationMs: 1200, outputTokens: 30, tokensPerSecond: 25 } }),
    }), env as never, { waitUntil: () => undefined } as never);
    const resumed = await growthRequest();
    expect(resumed.status).toBe(200);
    expect(await bodyOf(resumed)).toMatchObject({ summary: "실측 지표를 기준으로 작은 실험을 이어가면 좋겠습니다." });
    expect(connection.prepare("SELECT COUNT(*) AS count FROM local_ai_jobs WHERE job_type='GROWTH'").get()).toMatchObject({ count: 1 });
  });

  it("uses Cloudflare AI fallback only after an opted-in transient Local AI failure exhausts retries", async () => {
    env.AUTH_MODE = "LEGACY";
    await apiRequest("/api/growth/settings", "PUT", { enabled: true });
    await apiRequest("/api/local-ai/settings", "PUT", { enabled: true, growthEnabled: true, fallbackEnabled: true, mode: "DIRECT", selectedModelId: "gemma4:26b" });
    (env.AI as { run: () => Promise<unknown> }).run = async () => ({ response: JSON.stringify({
      summary: "실측 표본을 바탕으로 작은 실험을 이어가세요.", observations: [], nextExperiments: [], cautions: [],
    }) });
    const inventory = { agentId: "fallback-agent-001", displayName: "Mock Agent", runtimeReady: true, models: [{ modelId: "gemma4:26b", sizeBytes: 1000 }] };
    const poll = async () => worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" }, body: JSON.stringify(inventory),
    }), env as never, { waitUntil: () => undefined } as never);
    await poll();
    const requestGrowth = () => apiRequest("/api/growth/analytics/strategy", "POST", {});
    const queued = await bodyOf(await requestGrowth());
    connection.prepare("UPDATE local_ai_jobs SET max_attempts=1 WHERE id=?").run(queued.jobId);
    const claimed = await bodyOf(await poll());
    const failed = await worker.fetch(new Request(`https://agent.example/api/local-ai/agent/jobs/${queued.jobId}/complete`, {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId: inventory.agentId, leaseToken: claimed.job.leaseToken, status: "FAILED",
        errorCode: "OLLAMA_CONNECTION_FAILED", errorMessage: "Local Ollama was unavailable.", retryable: true }),
    }), env as never, { waitUntil: () => undefined } as never);
    expect(await bodyOf(failed)).toMatchObject({ status: "FAILED", retryScheduled: false });
    const result = await requestGrowth();
    expect(result.status).toBe(200);
    expect(await bodyOf(result)).toMatchObject({ summary: "실측 표본을 바탕으로 작은 실험을 이어가세요." });
    expect(connection.prepare("SELECT provider,fallback_used,success FROM ai_usage WHERE fallback_used=1 ORDER BY created_at_utc DESC LIMIT 1").get())
      .toMatchObject({ provider: "CLOUDFLARE_WORKERS_AI", fallback_used: 1, success: 1 });
  });

  it("does not use Cloudflare AI fallback for a non-retryable Local AI 4xx failure", async () => {
    env.AUTH_MODE = "LEGACY";
    await apiRequest("/api/growth/settings", "PUT", { enabled: true });
    await apiRequest("/api/local-ai/settings", "PUT", { enabled: true, growthEnabled: true, fallbackEnabled: true, mode: "DIRECT", selectedModelId: "gemma4:26b" });
    const aiRun = vi.spyOn(env.AI as { run: (...args: unknown[]) => Promise<unknown> }, "run");
    const inventory = { agentId: "bad-request-agent", displayName: "Mock Agent", runtimeReady: true, models: [{ modelId: "gemma4:26b", sizeBytes: 1000 }] };
    const poll = () => worker.fetch(new Request("https://agent.example/api/local-ai/agent/poll", {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" }, body: JSON.stringify(inventory),
    }), env as never, { waitUntil: () => undefined } as never);
    await poll();
    const requestGrowth = () => apiRequest("/api/growth/analytics/strategy", "POST", {});
    const queued = await bodyOf(await requestGrowth());
    connection.prepare("UPDATE local_ai_jobs SET max_attempts=1 WHERE id=?").run(queued.jobId);
    const claimed = await bodyOf(await poll());
    await worker.fetch(new Request(`https://agent.example/api/local-ai/agent/jobs/${queued.jobId}/complete`, {
      method: "POST", headers: { "content-type": "application/json", "x-local-ai-agent-key": "agent-secret-for-test" },
      body: JSON.stringify({ agentId: inventory.agentId, leaseToken: claimed.job.leaseToken, status: "FAILED",
        errorCode: "OLLAMA_HTTP_401", errorMessage: "Ollama rejected the request.", retryable: false }),
    }), env as never, { waitUntil: () => undefined } as never);
    expect((await requestGrowth()).status).toBe(502);
    expect(aiRun).not.toHaveBeenCalled();
    expect(connection.prepare("SELECT COUNT(*) AS count FROM ai_usage WHERE provider='CLOUDFLARE_WORKERS_AI'").get()).toMatchObject({ count: 0 });
  });
});

async function dashboardCall(path: string, body?: unknown, method = 'POST', cookie = ''): Promise<Response> {
  return worker.fetch(new Request(`https://agent.example${path}`, {
    method, headers: { 'content-type': 'application/json', 'X-SocialAI-Key': 'test-command-key', ...(cookie ? { cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env as never, { waitUntil: (p: Promise<unknown>) => background.push(p) } as never);
}
async function candidateForQa(risk = 'Safe'): Promise<any> {
  const result = await bodyOf(await call({ intent: 'REGISTER_CANDIDATE', sourceType: 'Codex', source }));
  const id = result.candidates[0].candidateId;
  connection.prepare('UPDATE candidates SET risk=? WHERE id=?').run(risk, id);
  return connection.prepare('SELECT * FROM candidates WHERE id=?').get(id);
}
function mockThreads(mode: 'success' | 'missing-id' | 'network' | 'unauthorized' = 'success') {
  env.PUBLISH_MODE = 'LIVE'; env.THREADS_ACCESS_TOKEN = 'test-only-token';
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (!String(input).includes('graph.threads.net')) throw new Error('unexpected external request');
    if (String(input).endsWith('threads_publish')) {
      if (mode === 'network') throw new TypeError('connection interrupted');
      return new Response(JSON.stringify(mode === 'missing-id' ? {} : { id: 'qa-post-id' }));
    }
    return mode === 'unauthorized' ? new Response('{}', { status: 401 }) : new Response(JSON.stringify({ id: 'qa-container-id' }));
  });
}
async function cron() {
  await worker.scheduled({ scheduledTime: Date.parse('2026-10-07T12:11:00Z'), cron: '* * * * *' } as never,
    env as never, { waitUntil: (p: Promise<unknown>) => background.push(p) } as never);
  await Promise.all(background);
}

describe('publication stability regression', () => {
  it('runs Command API -> SQLite -> concurrent Cron -> publisher exactly once', async () => {
    const candidate = await candidateForQa();
    expect((await call({ intent: 'SCHEDULE_POST', candidateId: candidate.id, scheduledAt: new Date(Date.now() + 600000).toISOString() })).status).toBe(200);
    connection.prepare('UPDATE candidates SET scheduled_at_utc=? WHERE id=?').run(new Date(Date.now() - 60000).toISOString(), candidate.id);
    const network = mockThreads();
    await Promise.all([cron(), cron()]);
    await cron();
    expect(network.mock.calls.filter(([url]) => String(url).endsWith('threads_publish'))).toHaveLength(1);
    expect(connection.prepare('SELECT status,publication_state,external_post_id FROM candidates WHERE id=?').get(candidate.id))
      .toMatchObject({ status: 'Published', publication_state: 'Succeeded', external_post_id: 'qa-post-id' });
    expect(connection.prepare('SELECT COUNT(*) count FROM schedule_reservations WHERE candidate_id=?').get(candidate.id)).toMatchObject({ count: 0 });
  });
  it('does not simulate the same due candidate every minute', async () => {
    const candidate = await candidateForQa();
    await call({ intent: 'SCHEDULE_POST', candidateId: candidate.id, scheduledAt: new Date(Date.now() + 600000).toISOString() });
    connection.prepare('UPDATE candidates SET scheduled_at_utc=? WHERE id=?').run(new Date(0).toISOString(), candidate.id);
    await cron(); await cron();
    expect(connection.prepare('SELECT COUNT(*) count FROM publication_attempts').get()).toMatchObject({ count: 1 });
    expect(connection.prepare('SELECT status FROM candidates WHERE id=?').get(candidate.id)).toMatchObject({ status: 'Approved' });
  });
  it.each(['missing-id', 'network'] as const)('locks an uncertain %s response against edits and retries', async mode => {
    const candidate = await candidateForQa(); const network = mockThreads(mode);
    const result = await bodyOf(await call({ intent: 'PUBLISH_NOW', candidateId: candidate.id }));
    expect(result.result.state).toBe('Uncertain');
    env.AUTH_MODE = 'LEGACY';
    expect((await dashboardCall(`/api/candidates/${candidate.id}`, { content: source }, 'PUT')).status).toBe(409);
    expect((await dashboardCall(`/api/candidates/${candidate.id}/approve`, {})).status).toBe(409);
    await dashboardCall(`/api/candidates/${candidate.id}/delete`, {});
    await dashboardCall(`/api/candidates/${candidate.id}/restore`, {});
    expect((await call({ intent: 'PUBLISH_NOW', candidateId: candidate.id })).status).toBe(409);
    expect(network.mock.calls.filter(([url]) => String(url).endsWith('threads_publish'))).toHaveLength(1);
  });
  it('records authentication failure without a published state or retry', async () => {
    const candidate = await candidateForQa(); mockThreads('unauthorized');
    const result = await bodyOf(await call({ intent: 'PUBLISH_NOW', candidateId: candidate.id }));
    expect(result.result.state).toBe('Failed');
    expect(connection.prepare('SELECT status,external_post_id FROM candidates WHERE id=?').get(candidate.id)).toMatchObject({ status: 'Failed', external_post_id: null });
  });
  it('blocks editing, scheduling and deleting while the external request is in flight', async () => {
    const candidate = await candidateForQa(); env.AUTH_MODE = 'LEGACY'; env.PUBLISH_MODE = 'LIVE'; env.THREADS_ACCESS_TOKEN = 'test-only-token';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      if (String(input).endsWith('/threads')) {
        expect((await dashboardCall(`/api/candidates/${candidate.id}`, { content: source }, 'PUT')).status).toBe(409);
        expect((await dashboardCall(`/api/candidates/${candidate.id}/schedule`, { scheduledAtUtc: new Date(Date.now() + 3600000).toISOString() })).status).toBe(409);
        expect((await dashboardCall(`/api/candidates/${candidate.id}/delete`, {})).status).toBe(409);
      }
      return new Response(JSON.stringify({ id: 'qa-id' }));
    });
    expect((await bodyOf(await call({ intent: 'PUBLISH_NOW', candidateId: candidate.id }))).result.state).toBe('Succeeded');
  });
  it('rechecks current safety rules before a due publication', async () => {
    const candidate = await candidateForQa();
    await call({ intent: 'SCHEDULE_POST', candidateId: candidate.id, scheduledAt: new Date(Date.now() + 600000).toISOString() });
    connection.prepare('UPDATE candidates SET scheduled_at_utc=?,content=? WHERE id=?').run(new Date(0).toISOString(), 'api_key=synthetic_test_value_only', candidate.id);
    const network = mockThreads(); await cron();
    expect(network).not.toHaveBeenCalled();
    expect(connection.prepare('SELECT publication_state FROM candidates WHERE id=?').get(candidate.id)).toMatchObject({ publication_state: 'Blocked' });
  });
});

describe('explicit dashboard safety override', () => {
  it.each(['Review', 'Blocked'])('publishes reviewed %s content and records an audit', async risk => {
    const candidate = await candidateForQa(risk); env.AUTH_MODE = 'LEGACY'; mockThreads();
    const response = await dashboardCall(`/api/candidates/${candidate.id}/publish-now`, { confirm: true, safetyOverride: true, reviewedVersion: candidate.version });
    expect(response.status).toBe(200);
    expect((await bodyOf(response)).state).toBe('Succeeded');
    expect(connection.prepare('SELECT safety_result,override_used,publish_result FROM safety_overrides').get())
      .toMatchObject({ safety_result: risk, override_used: 1, publish_result: 'Succeeded' });
  });
  it('requires the version of the content that was reviewed', async () => {
    const candidate = await candidateForQa('Blocked'); env.AUTH_MODE = 'LEGACY';
    expect((await dashboardCall(`/api/candidates/${candidate.id}/publish-now`, { confirm: true, safetyOverride: true, reviewedVersion: 999 })).status).toBe(409);
  });
  it.each(['GOOGLE_CLIENT_SECRET=synthetic_test_value_only', '-----BEGIN PRIVATE KEY-----\nsynthetic test fixture\n-----END PRIVATE KEY-----'])('does not override credential material', async content => {
    const candidate = await candidateForQa('Blocked'); env.AUTH_MODE = 'LEGACY';
    connection.prepare('UPDATE candidates SET content=? WHERE id=?').run(content, candidate.id);
    const network = mockThreads();
    expect((await dashboardCall(`/api/candidates/${candidate.id}/publish-now`, { confirm: true, safetyOverride: true, reviewedVersion: candidate.version })).status).toBe(422);
    expect(network).not.toHaveBeenCalled();
  });
  it('does not accept override fields through the adapter contract', async () => {
    expect((await call({ intent: 'PUBLISH_NOW', candidateId: 'test', safetyOverride: true })).status).toBe(400);
  });
});

describe('Google OAuth regression', () => {
  it('rejects a callback from a different browser and malformed cookies', async () => {
    const login = await dashboardCall('/api/auth/login', undefined, 'GET');
    expect(login.status).toBe(302);
    const url = new URL(login.headers.get('location')!);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const network = vi.spyOn(globalThis, 'fetch');
    const denied = await dashboardCall(`/api/auth/callback?state=${url.searchParams.get('state')}&code=qa`, undefined, 'GET');
    expect(denied.headers.get('location')).toContain('authError=');
    expect(network).not.toHaveBeenCalled();
    expect((await dashboardCall('/api/auth/config', undefined, 'GET', 'socialai_session=%ZZ')).status).toBe(200);
  });
  it('verifies a signed ID token, consumes state once, and revokes the session on logout', async () => {
    const login = await dashboardCall('/api/auth/login', undefined, 'GET');
    const authUrl = new URL(login.headers.get('location')!);
    const state = authUrl.searchParams.get('state')!;
    const nonce = authUrl.searchParams.get('nonce')!;
    const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]), hash: 'SHA-256' }, true, ['sign','verify']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const enc = (value: unknown) => b64(new TextEncoder().encode(JSON.stringify(value)));
    const unsigned = `${enc({ alg: 'RS256', kid: 'qa' })}.${enc({ iss: 'https://accounts.google.com', aud: 'configured', exp: Math.floor(Date.now()/1000)+3600, email: 'owner@example.test', email_verified: true, nonce })}`;
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(unsigned));
    const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => String(input).includes('/token')
      ? new Response(JSON.stringify({ id_token: `${unsigned}.${b64(new Uint8Array(signature))}` }))
      : new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'qa' }] })));
    const response = await dashboardCall(`/api/auth/callback?state=${state}&code=qa`, undefined, 'GET', `socialai_oauth_state=${state}`);
    expect(response.headers.get('location')).toBe('https://agent.example/#home');
    const session = response.headers.get('set-cookie')!.match(/socialai_session=[^;]+/)![0];
    expect((await bodyOf(await dashboardCall('/api/auth/config', undefined, 'GET', session))).authenticated).toBe(true);
    const repeat = await dashboardCall(`/api/auth/callback?state=${state}&code=qa`, undefined, 'GET', `socialai_oauth_state=${state}`);
    expect(repeat.headers.get('location')).toContain('authError='); expect(network).toHaveBeenCalledTimes(2);
    await dashboardCall('/api/auth/logout', {}, 'POST', session);
    expect((await bodyOf(await dashboardCall('/api/auth/config', undefined, 'GET', session))).authenticated).toBe(false);
  });
});

describe('approval idempotency and deadline recovery', () => {
  const deadline = new Date('2026-12-30T17:30:00+09:00');
  const at = (hhmm: string) => new Date(`2026-12-30T${hhmm}:00+09:00`);
  const setClock = (now: Date) => vi.useFakeTimers({ toFake: ['Date'], now });
  async function tick(now: Date) {
    setClock(now);
    await worker.scheduled({ scheduledTime: now.getTime(), cron: '* * * * *' } as never,
      env as never, { waitUntil: (p: Promise<unknown>) => background.push(p) } as never);
    await Promise.all(background);
  }
  const row = (id: string) => connection.prepare('SELECT * FROM candidates WHERE id=?').get(id) as Record<string, any>;
  const events = (id: string, action: string) => (connection.prepare('SELECT details FROM candidate_events WHERE candidate_id=? AND action=? ORDER BY created_at_utc').all(id, action) as Array<{ details: string }>)
    .map((item) => JSON.parse(item.details) as Record<string, any>);
  const marker = () => (connection.prepare("SELECT setting_value v FROM system_settings WHERE setting_key='deadline_autopilot_last_run'").get() as { v: string } | undefined)?.v;
  const approve = (id: string, body: unknown = {}) => dashboardCall(`/api/candidates/${id}/approve`, body);
  const publishCalls = (network: { mock: { calls: unknown[][] } }) => network.mock.calls.filter(([url]) => String(url).endsWith('threads_publish')).length;
  // Makes every approval UPDATE fail inside the database, without touching the application code.
  const breakApproval = () => connection.exec("CREATE TRIGGER qa_block_approve BEFORE UPDATE OF status ON candidates WHEN NEW.status='Approved' AND OLD.status='Pending' BEGIN SELECT RAISE(ABORT,'qa_forced_failure'); END");
  const repairApproval = () => connection.exec('DROP TRIGGER qa_block_approve');

  beforeEach(() => {
    setClock(new Date(deadline.getTime() - 3600000));
    env.AUTH_MODE = 'LEGACY';
    for (const key of ['automatic_github_collection', 'gap_filler_enabled', 'web_search_enabled']) {
      connection.prepare("INSERT INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES(?,'false','x') ON CONFLICT(setting_key) DO UPDATE SET setting_value='false'").run(key);
    }
  });
  afterEach(() => { vi.useRealTimers(); });

  it('approves a pending candidate normally even though the reservation trigger adds to D1 changes', async () => {
    const candidate = await candidateForQa(); const slot = at('19:00').toISOString();
    const response = await approve(candidate.id, { scheduledAtUtc: slot });
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toMatchObject({ status: 'Approved', scheduledAtUtc: slot });
    expect(events(candidate.id, 'APPROVED')).toHaveLength(1);
    expect(connection.prepare('SELECT slot_utc FROM schedule_reservations WHERE candidate_id=?').get(candidate.id)).toMatchObject({ slot_utc: slot });
  });

  it('returns the current state when an approved candidate is approved again', async () => {
    const candidate = await candidateForQa(); const slot = at('19:00').toISOString();
    await approve(candidate.id, { scheduledAtUtc: slot });
    const before = row(candidate.id);
    const again = await approve(candidate.id, { scheduledAtUtc: at('20:00').toISOString() });
    expect(again.status).toBe(200);
    expect(await bodyOf(again)).toMatchObject({ status: 'Approved', scheduledAtUtc: slot, alreadyApproved: true });
    expect(row(candidate.id)).toEqual(before);
    expect(events(candidate.id, 'APPROVED')).toHaveLength(1);
    expect(connection.prepare('SELECT COUNT(*) count FROM schedule_reservations').get()).toMatchObject({ count: 1 });
  });

  it('returns the current state for a published candidate and never publishes it twice', async () => {
    const candidate = await candidateForQa(); const network = mockThreads();
    await approve(candidate.id, { scheduledAtUtc: at('18:00').toISOString() });
    await tick(at('18:00'));
    expect(row(candidate.id)).toMatchObject({ status: 'Published', external_post_id: 'qa-post-id' });
    const again = await approve(candidate.id);
    expect(again.status).toBe(200);
    expect(await bodyOf(again)).toMatchObject({ status: 'Published', externalPostId: 'qa-post-id', alreadyApproved: true });
    await tick(at('18:01')); await tick(at('19:00'));
    expect(publishCalls(network)).toBe(1);
    expect(connection.prepare('SELECT COUNT(*) count FROM publication_attempts').get()).toMatchObject({ count: 1 });
  });

  it('keeps one approval when two requests race', async () => {
    const candidate = await candidateForQa();
    const responses = await Promise.all([approve(candidate.id), approve(candidate.id)]);
    expect(responses.map((item) => item.status)).toEqual([200, 200]);
    expect(events(candidate.id, 'APPROVED')).toHaveLength(1);
    expect(connection.prepare('SELECT slot_utc FROM schedule_reservations WHERE candidate_id=?').get(candidate.id)).toMatchObject({ slot_utc: row(candidate.id).scheduled_at_utc });
  });

  it('recovers from a reservation left behind by an unapproved candidate', async () => {
    const candidate = await candidateForQa();
    connection.prepare("INSERT INTO schedule_reservations VALUES(?,?,'Auto','x')").run(at('21:00').toISOString(), candidate.id);
    expect((await approve(candidate.id, { scheduledAtUtc: at('19:00').toISOString() })).status).toBe(200);
  });

  it('does not report a conflict for schedule changes, cancellation, edits or deletion that were saved', async () => {
    const candidate = await candidateForQa(); await approve(candidate.id);
    expect((await dashboardCall(`/api/candidates/${candidate.id}/schedule`, { scheduledAtUtc: at('20:30').toISOString() })).status).toBe(200);
    expect((await dashboardCall(`/api/candidates/${candidate.id}/cancel-approval`, {})).status).toBe(200);
    await approve(candidate.id);
    expect((await dashboardCall(`/api/candidates/${candidate.id}`, { content: `${source} 수정했다.` }, 'PUT')).status).toBe(200);
    connection.prepare('UPDATE candidates SET duplicate_check_passed=1 WHERE id=?').run(candidate.id);
    await approve(candidate.id);
    expect((await dashboardCall(`/api/candidates/${candidate.id}/delete`, {})).status).toBe(200);
  });

  it('schedules the 17:30 post once and publishes it once at 18:00', async () => {
    const candidate = await candidateForQa(); const network = mockThreads();
    await tick(deadline);
    expect(marker()).toBe('2026-12-30|scheduled');
    await tick(at('17:31')); await tick(at('17:40')); await tick(at('18:00')); await tick(at('18:01'));
    expect(row(candidate.id)).toMatchObject({ status: 'Published' });
    expect(publishCalls(network)).toBe(1);
  });

  it('recovers once on the same day after a failed 17:30 approval', async () => {
    const candidate = await candidateForQa(); mockThreads(); breakApproval();
    await tick(deadline);
    expect(marker()).toBe('2026-12-30|recovery_pending');
    repairApproval();
    await tick(at('17:35')); expect(row(candidate.id).status).toBe('Pending');
    await tick(at('17:40'));
    expect(marker()).toBe('2026-12-30|scheduled');
    expect(row(candidate.id)).toMatchObject({ status: 'Approved', scheduled_at_utc: at('18:00').toISOString() });
    expect((await bodyOf(await dashboardCall('/api/dashboard', undefined, 'GET'))).today.issueCount).toBe(0);
  });

  it('logs both failures and counts the problem on the dashboard when recovery also fails', async () => {
    const candidate = await candidateForQa(); mockThreads(); breakApproval();
    await tick(deadline); await tick(at('17:40')); await tick(at('17:41')); await tick(at('18:30'));
    expect(marker()).toBe('2026-12-30|approve_failed_400');
    const failures = events(candidate.id, 'APPROVE_FAILED');
    expect(failures).toHaveLength(2);
    expect(failures[0]).toMatchObject({ candidateId: candidate.id, scheduledAtUtc: at('18:00').toISOString(), attemptedAtUtc: deadline.toISOString(),
      previousStatus: 'Pending', previousPublicationState: 'Idle', responseStatus: 400 });
    expect(failures[0]!.responseBody).toContain('qa_forced_failure');
    expect(JSON.stringify(failures)).not.toContain('test-only-token');
    const dashboard = await bodyOf(await dashboardCall('/api/dashboard', undefined, 'GET'));
    expect(dashboard.today.issueCount).toBe(1);
    expect(dashboard.issues).toHaveLength(1);
    expect(dashboard.issues[0].title).toContain('17:30');
  });

  it('retries a definitely rejected publication once, then reports it', async () => {
    const candidate = await candidateForQa(); env.PUBLISH_MODE = 'LIVE'; env.THREADS_ACCESS_TOKEN = 'test-only-token';
    const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      error: { type: 'OAuthException', code: 100, error_subcode: 33, message: 'Unsupported post request' } }), { status: 400 }));
    await tick(deadline); await tick(at('18:00'));
    expect(row(candidate.id)).toMatchObject({ status: 'Failed', publication_state: 'Failed' });
    await tick(at('18:05')); expect(row(candidate.id).status).toBe('Failed');
    await tick(at('18:10')); expect(row(candidate.id)).toMatchObject({ status: 'Approved', scheduled_at_utc: at('19:00').toISOString() });
    await tick(at('19:00')); await tick(at('19:10')); await tick(at('20:00'));
    expect(network).toHaveBeenCalledTimes(2);
    expect(marker()).toBe('2026-12-30|publish_failed');
    expect((await bodyOf(await dashboardCall('/api/dashboard', undefined, 'GET'))).today.issueCount).toBe(1);
  });

  it('never retries a publication whose result is uncertain', async () => {
    const candidate = await candidateForQa(); const network = mockThreads('network');
    await tick(deadline); await tick(at('18:00')); await tick(at('18:10')); await tick(at('19:00'));
    expect(row(candidate.id)).toMatchObject({ publication_state: 'Uncertain' });
    expect(publishCalls(network)).toBe(1);
  });
});
