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
  run(): Promise<{ meta: { changes: number } }> { return Promise.resolve({ meta: { changes: Number(this.connection.prepare(this.sql).run(...this.values).changes) } }); }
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
  "0009_google_cloud_run_ai.sql",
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

afterEach(() => connection.close());

async function call(body: Record<string, unknown>, apiKey = "test-command-key"): Promise<Response> {
  const request = new Request("https://agent.example/api/commands", {
    method: "POST",
    headers: { "content-type": "application/json", ...(apiKey ? { "X-SocialAI-Key": apiKey } : {}) },
    body: JSON.stringify(body),
  });
  const context = { waitUntil: (promise: Promise<unknown>) => { background.push(promise); } };
  return worker.fetch(request, env as never, context as never);
}

async function bodyOf(response: Response): Promise<Record<string, any>> { return response.json() as Promise<Record<string, any>>; }

const source = "이번 작업에서는 대화에서 필요한 핵심 정보만 분리해 공통 API로 전달했다. 각 요청은 먼저 입력 형식과 안전 조건을 확인하고, 그 다음에 기존 예약과 게시 흐름을 재사용한다. 이렇게 경계를 나누면 여러 클라이언트가 같은 동작을 공유하면서도 오류 원인을 쉽게 추적할 수 있다.";

describe("shared Command API integration", () => {
  it("authenticates the adapter key even when Google OAuth is enabled", async () => {
    const denied = await call({ intent: "GET_STATUS" }, "wrong-key");
    expect(denied.status).toBe(401);
    const accepted = await call({ intent: "GET_STATUS" });
    expect(accepted.status).toBe(200);
    expect(await bodyOf(accepted)).toMatchObject({ intent: "GET_STATUS", ok: true });
  });

  it("records Cloud Run usage and atomically blocks daily, monthly-request, CPU and memory budgets", async () => {
    const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`;
    Object.assign(env, { GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: "service_account",
      client_email: "socialai-test@example.iam.gserviceaccount.com", private_key: pem }) });
    for (const [key, value] of Object.entries({
      ai_provider: "GOOGLE_CLOUD_RUN", ai_model: "gemma-4-e2b",
      google_cloud_run_gemma_endpoint: "https://socialai-budget-test.a.run.app",
      google_cloud_run_daily_request_limit: "10", google_cloud_run_monthly_request_limit: "10",
      google_cloud_run_monthly_cpu_seconds_limit: "90000", google_cloud_run_monthly_memory_gib_seconds_limit: "180000",
    })) connection.prepare(`INSERT INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES(?,?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at_utc=excluded.updated_at_utc`)
      .run(key, value, new Date().toISOString());

    const originalFetch = globalThis.fetch;
    let modelCalls = 0;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") return Response.json({ id_token: "test-id-token", expires_in: 3600 });
      if (url === "https://socialai-budget-test.a.run.app/v1/chat/completions") {
        modelCalls++;
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-id-token");
        return Response.json({ choices: [{ message: { content: JSON.stringify({ posts: [{
          title: "복잡한 흐름을 나누는 방법",
          content: "복잡한 기능을 작게 나누면 변경 범위를 좁힐 수 있습니다. 먼저 입력 검증과 실행을 분리하고, 각 단계의 결과를 기록하면 문제가 생겼을 때 원인을 찾고 안전하게 재시도하기 쉬워집니다.",
        }] }) } }] });
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    try {
      const first = await call({ intent: "REGISTER_CANDIDATE", sourceType: "Codex", source: `${source} cloudrun-allowed` });
      expect(first.status).toBe(201);
      const success = connection.prepare(`SELECT provider,model,success,reservation_state,duration_ms,cpu_seconds_estimated,
        memory_gib_seconds_estimated,requested_provider FROM ai_usage WHERE provider='GOOGLE_CLOUD_RUN' AND cost_blocked=0`).get() as Record<string, unknown>;
      expect(success).toMatchObject({ provider: "GOOGLE_CLOUD_RUN", model: "gemma-4-e2b", success: 1,
        reservation_state: "RECORDED", requested_provider: "GOOGLE_CLOUD_RUN" });
      expect(Number(success.cpu_seconds_estimated)).toBeGreaterThan(0);
      expect(Number(success.memory_gib_seconds_estimated)).toBeGreaterThan(0);

      const updateBudget = (key: string, value: number) => connection.prepare(
        "UPDATE system_settings SET setting_value=?,updated_at_utc=? WHERE setting_key=?")
        .run(String(value), new Date().toISOString(), key);
      updateBudget("google_cloud_run_monthly_cpu_seconds_limit", Number(success.cpu_seconds_estimated));
      const cpuBlocked = await call({ intent: "REGISTER_CANDIDATE", sourceType: "Codex", source: `${source} cloudrun-cpu-blocked` });
      expect(cpuBlocked.status).toBe(429);
      expect(await bodyOf(cpuBlocked)).toMatchObject({ error: "cloud_run_budget_exceeded", originalPreserved: true });

      updateBudget("google_cloud_run_monthly_cpu_seconds_limit", 90000);
      updateBudget("google_cloud_run_monthly_memory_gib_seconds_limit", Number(success.memory_gib_seconds_estimated));
      const memoryBlocked = await call({ intent: "REGISTER_CANDIDATE", sourceType: "Codex", source: `${source} cloudrun-memory-blocked` });
      expect(memoryBlocked.status).toBe(429);
      expect(await bodyOf(memoryBlocked)).toMatchObject({ error: "cloud_run_budget_exceeded", originalPreserved: true });

      updateBudget("google_cloud_run_monthly_memory_gib_seconds_limit", 180000);
      updateBudget("google_cloud_run_monthly_request_limit", 1);
      const monthlyBlocked = await call({ intent: "REGISTER_CANDIDATE", sourceType: "Codex", source: `${source} cloudrun-monthly-blocked` });
      expect(monthlyBlocked.status).toBe(429);

      updateBudget("google_cloud_run_monthly_request_limit", 10);
      updateBudget("google_cloud_run_daily_request_limit", 1);
      const dailyBlocked = await call({ intent: "REGISTER_CANDIDATE", sourceType: "Codex", source: `${source} cloudrun-daily-blocked` });
      expect(dailyBlocked.status).toBe(429);
      expect(await bodyOf(dailyBlocked)).toMatchObject({ error: "cloud_run_budget_exceeded", originalPreserved: true });
      expect(modelCalls).toBe(1);
      const blocked = connection.prepare(`SELECT COUNT(*) count FROM ai_usage WHERE provider='GOOGLE_CLOUD_RUN'
        AND cost_blocked=1 AND reservation_state='BLOCKED' AND error_code='CLOUD_RUN_LIMIT_EXCEEDED'`).get() as { count: number };
      expect(blocked.count).toBe(4);
      const input = connection.prepare(`SELECT COUNT(*) count FROM content_inputs WHERE raw_content LIKE '%cloudrun-%'`).get() as { count: number };
      expect(input.count).toBe(5);
    } finally {
      globalThis.fetch = originalFetch;
    }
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
