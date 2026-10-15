import { describe, expect, it, vi } from "vitest";
import { sanitize } from "../src/core";
import { routeGrowthStudio, type GrowthDependencies, type GrowthEnv } from "../src/growth-studio";

type Row = Record<string, unknown>;

class Statement {
  private values: unknown[] = [];
  constructor(private readonly db: Database, private readonly sql: string) {}
  bind(...values: unknown[]): this { this.values = values; return this; }
  async first<T>(): Promise<T | null> { return this.db.first(this.sql, this.values) as T | null; }
  async all<T>(): Promise<D1Result<T>> { return { results: this.db.all(this.sql, this.values) as T[], success: true, meta: {} } as D1Result<T>; }
  async run<T>(): Promise<D1Result<T>> { return this.db.run(this.sql, this.values) as D1Result<T>; }
}

class Database {
  settings = new Map<string, string>();
  drafts = new Map<string, Row>();
  trends = new Map<string, Row>();
  publicTrends = new Map<string, Row>();
  arxivNextAllowedAt = "";
  failBatch = false;
  recommendations: Row[] = [];
  cache = new Map<string, string>();
  writes: string[] = [];
  events: Row[] = [];
  prepare(sql: string): Statement { return new Statement(this, sql); }
  async batch(statements: Statement[]): Promise<D1Result[]> { if (this.failBatch) throw new Error("simulated D1 failure"); const results: D1Result[] = []; for (const statement of statements) results.push(await statement.run()); return results; }
  first(sql: string, values: unknown[]): Row | null {
    if (sql.includes("FROM growth_ai_cache")) { const value = this.cache.get(String(values[0])); return value ? { response_json: value } : null; }
    if (sql.includes("FROM growth_drafts WHERE id=?")) return this.drafts.get(String(values[0])) ?? null;
    if (sql.includes("FROM growth_trend_items WHERE id=?")) return this.trends.get(String(values[0])) ?? null;
    if (sql.includes("FROM growth_public_trends WHERE id=?")) return this.publicTrends.get(String(values[0])) ?? null;
    if (sql.includes("FROM growth_keywords WHERE id=? AND enabled=1")) return { id: values[0], keyword: "AI" };
    if (sql.includes("COALESCE(MAX(version)")) return { version: 0 };
    if (sql.includes("COUNT(*) total") && sql.includes("growth_drafts")) return { total: this.drafts.size, drafts: this.drafts.size, promoted: 0 };
    if (sql.includes("COUNT(*) count") && sql.includes("growth_trend_items")) return { count: 0 };
    if (sql.includes("FROM growth_series WHERE id=?")) return { id: values[0], title: "작은 자동화", description: "실무 AI 기록" };
    return null;
  }
  all(sql: string, values: unknown[]): Row[] {
    if (sql.includes("FROM growth_settings")) return [...this.settings].map(([setting_key, setting_value]) => ({ setting_key, setting_value }));
    if (sql.includes("FROM growth_recommendations")) return this.recommendations.filter((item) => item.source_hash === values[0]).slice(0, 3);
    if (sql.includes("FROM growth_drafts")) return [...this.drafts.values()];
    if (sql.includes("FROM growth_trend_items")) return [...this.trends.values()];
    if (sql.includes("FROM growth_public_trends")) {
      const categoryIndex = sql.indexOf("category=?") >= 0 ? values.indexOf("AI") >= 0 || values.indexOf("DEVELOPMENT") >= 0 ? values.findIndex((value) => value === "AI" || value === "DEVELOPMENT") : -1 : -1;
      const sourceIndex = values.findIndex((value) => ["hackernews", "arxiv", "cloudflare"].includes(String(value)));
      return [...this.publicTrends.values()].filter((item) => (categoryIndex < 0 || item.category === values[categoryIndex])
        && (sourceIndex < 0 || item.source_key === values[sourceIndex]));
    }
    if (sql.includes("FROM content_inputs")) return [];
    return [];
  }
  run(sql: string, values: unknown[]): D1Result {
    this.writes.push(sql);
    if (sql.includes("INSERT INTO growth_events") && sql.includes("TREND_RESULTS_DELETED")) this.events.push({ event_type: "TREND_RESULTS_DELETED", entity_type: "privacy_request", entity_id: null });
    else if (sql.includes("INSERT INTO growth_events")) this.events.push({ event_type: values[1], entity_id: values[3], details_json: values[4] });
    if (sql.includes("DELETE FROM growth_events WHERE entity_type='trend_item' AND entity_id=?")) {
      const before = this.events.length; this.events = this.events.filter((item) => !(item.entity_type === "trend_item" && item.entity_id === values[0]));
      return { success: true, meta: { changes: before - this.events.length } } as D1Result;
    }
    if (sql.includes("DELETE FROM growth_events WHERE entity_type='trend_item'")) {
      const before = this.events.length; this.events = this.events.filter((item) => item.entity_type !== "trend_item");
      return { success: true, meta: { changes: before - this.events.length } } as D1Result;
    }
    if (sql.includes("DELETE FROM growth_trend_items WHERE id=?")) {
      const deleted = this.trends.delete(String(values[0]));
      return { success: true, meta: { changes: deleted ? 1 : 0 } } as D1Result;
    }
    if (sql.includes("DELETE FROM growth_trend_items")) {
      const deleted = this.trends.size; this.trends.clear();
      return { success: true, meta: { changes: deleted } } as D1Result;
    }
    if (sql.includes("INSERT INTO growth_settings")) this.settings.set(String(values[0]), String(values[1]));
    if (sql.includes("INSERT INTO growth_public_trends")) {
      const [id, source_key, category, title, description, permalink, published_at_utc, fetched_at_utc] = values;
      const prior = [...this.publicTrends.values()].find((item) => item.source_key === source_key && item.permalink === permalink);
      this.publicTrends.set(String(prior?.id ?? id), { id: prior?.id ?? id, source_key, category, title, description, permalink, published_at_utc, fetched_at_utc });
    }
    if (sql.includes("INSERT INTO growth_public_source_cooldowns")) {
      const nextAllowedAt = String(values[0] ?? ""); const now = String(values[1] ?? "");
      if (!this.arxivNextAllowedAt || this.arxivNextAllowedAt <= now) { this.arxivNextAllowedAt = nextAllowedAt; return { success: true, meta: { changes: 1 } } as D1Result; }
      return { success: true, meta: { changes: 0 } } as D1Result;
    }
    if (sql.includes("INSERT OR IGNORE INTO growth_ai_cache")) {
      if (this.cache.has(String(values[0]))) return { success: true, meta: { changes: 0 } } as D1Result;
      this.cache.set(String(values[0]), String(values[2]));
      return { success: true, meta: { changes: 1 } } as D1Result;
    }
    if (sql.includes("UPDATE growth_ai_cache SET response_json")) this.cache.set(String(values[3]), String(values[0]));
    if (sql.includes("DELETE FROM growth_ai_cache WHERE cache_key=?")) this.cache.delete(String(values[0]));
    if (sql.includes("INSERT INTO growth_recommendations")) this.recommendations.push({ id: values[0], source_hash: values[1], source_title: values[2],
      source_text: values[3], audience: values[4], angle: values[5], hook: values[6], content: values[7], rationale: values[8], post_type: values[9], created_at_utc: values[10] });
    if (sql.includes("INSERT INTO growth_drafts") && sql.includes("VALUES(?,'POST',")) {
      const [id, title, topic, content, original_content, source_text, source_permalink, created_at_utc, updated_at_utc] = values;
      this.drafts.set(String(id), { id, kind: "POST", title, topic, content, original_content, source_text, source_permalink,
        source_candidate_id: null, status: "Draft", review_json: null, content_input_id: null, candidate_id: null, created_at_utc, updated_at_utc });
    } else if (sql.includes("INSERT INTO growth_drafts")) {
      const engagement = sql.includes("VALUES(?,?,?,'탐색 초안'");
      const [id, kind, title, topic, content, original_content, source_text, source_permalink, source_candidate_id, created_at_utc, updated_at_utc] = engagement
        ? [values[0], values[1], values[2], "탐색 초안", values[3], values[4], values[5], values[6], null, values[7], values[8]]
        : values;
      this.drafts.set(String(id), { id, kind, title, topic,
        content, original_content, source_text, source_permalink, source_candidate_id, status: "Draft", review_json: null, content_input_id: null, candidate_id: null,
        created_at_utc, updated_at_utc });
    }
    return { success: true, meta: { changes: 1 } } as D1Result;
  }
}

const aiReply = JSON.stringify({ recommendations: [
  { audience: "개발자", angle: "비용 관리", hook: "AI는 많이 쓰는 것보다 필요한 순간을 고르는 게 중요합니다.", content: "AI는 많이 쓰는 것보다 필요한 순간을 고르는 게 중요합니다. 선택 실행으로 비용과 품질을 함께 챙길 수 있어요.", rationale: "실무 적용 관점", type: "인사이트" },
  { audience: "AI 입문자", angle: "작은 시작", hook: "처음부터 자동화할 필요는 없어요.", content: "처음부터 자동화할 필요는 없어요. 먼저 입력과 결과를 분리하면 실수를 줄이고, 나중에 자동화 범위를 안전하게 넓힐 수 있습니다.", rationale: "작은 단계의 가치", type: "팁" },
  { audience: "기술 학습자", angle: "검증", hook: "AI 결과는 저장 전에 검토할 때 더 쓸모 있어집니다.", content: "AI 결과는 저장 전에 검토할 때 더 쓸모 있어집니다. 자동 생성과 자동 실행 사이에 사람의 확인 단계를 두면 운영도 한결 안전해집니다.", rationale: "검토 흐름 설명", type: "경험" },
] });

function setup(enabled = false) {
  const db = new Database(); if (enabled) db.settings.set("enabled", "true");
  const generateAi = vi.fn(async () => aiReply);
  const deps: GrowthDependencies = { generateAi, sanitizeContent: async (value) => sanitize(value) };
  return { db, deps, generateAi, env: { DB: db as unknown as D1Database } as GrowthEnv };
}

async function call(path: string, env: GrowthEnv, deps: GrowthDependencies, method = "GET", body?: unknown): Promise<Response> {
  const request = new Request(`https://socialai.test/api/growth${path}`, { method,
    headers: method === "GET" ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return (await routeGrowthStudio(request, env, new URL(request.url), deps)) as Response;
}

describe("Growth Studio safety and usage", () => {
  it("starts disabled and rejects AI requests without making an AI call", async () => {
    const { env, deps, generateAi } = setup();
    const settings = await (await call("/settings", env, deps)).json() as { flags: { enabled: boolean; autoReplyEnabled: boolean } };
    expect(settings.flags).toMatchObject({ enabled: false, autoReplyEnabled: false });
    const response = await call("/recommendations", env, deps, "POST", { sourceText: "긴 원문 내용입니다. ".repeat(12) });
    expect(response.status).toBe(423);
    expect(generateAi).not.toHaveBeenCalled();
  });

  it("makes recommendations only on request, caches by safe source and never creates candidates", async () => {
    const { env, deps, generateAi, db } = setup(true);
    const body = { title: "AI 운영", topic: "AI 활용", sourceText: "선택한 글만 AI로 처리하면 불필요한 호출을 줄이고, 결과를 검토한 뒤 다음 단계를 결정할 수 있다. ".repeat(2) };
    const first = await call("/recommendations", env, deps, "POST", body);
    const result = await first.json() as { items: unknown[]; aiCalls: number; candidateCreated: boolean };
    expect(first.status).toBe(201);
    expect(result).toMatchObject({ aiCalls: 1, candidateCreated: false });
    expect(result.items).toHaveLength(3);
    expect(generateAi).toHaveBeenCalledTimes(1);
    expect(db.writes.some((sql) => sql.includes("INSERT INTO candidates"))).toBe(false);
    const cached = await call("/recommendations", env, deps, "POST", body);
    expect(await cached.json()).toMatchObject({ aiCalls: 0, cached: true });
    expect(generateAi).toHaveBeenCalledTimes(1);
  });

  it("saves manually entered drafts without AI and leaves the publishing pipeline untouched", async () => {
    const { env, deps, generateAi, db } = setup(true);
    const response = await call("/drafts", env, deps, "POST", { title: "수동 초안", content: "새 모듈에서도 게시 전 검토 단계를 유지합니다." });
    expect(response.status).toBe(201);
    expect(generateAi).not.toHaveBeenCalled();
    expect(db.writes.some((sql) => sql.includes("INSERT INTO candidates"))).toBe(false);
    expect(db.writes.some((sql) => sql.toLowerCase().includes("threads"))).toBe(false);
  });

  it("does not auto-enable reply generation and requires both feature and user viewpoint", async () => {
    const { env, deps, generateAi } = setup(true);
    const disabled = await call("/engagement-drafts", env, deps, "POST", { kind: "REPLY", sourceText: "원문", sourcePermalink: "https://www.threads.com/@a/post/1", point: "제 관점은 이렇습니다." });
    expect(disabled.status).toBe(423);
    expect(generateAi).not.toHaveBeenCalled();
  });

  it("does not attempt keyword search without a server token", async () => {
    const { env, deps, generateAi, db } = setup(true);
    db.settings.set("radar_enabled", "true");
    const response = await call("/keywords/keyword-1/search", env, deps, "POST", { confirm: true, searchType: "TOP" });
    expect(response.status).toBe(424);
    expect(await response.json()).toMatchObject({ error: "threads_account_not_connected", externalSearchStarted: false });
    expect(generateAi).not.toHaveBeenCalled();
  });

  it("surfaces Meta error codes without exposing its message or the bearer token", async () => {
    const { env, deps, db } = setup(true);
    db.settings.set("radar_enabled", "true"); env.THREADS_ACCESS_TOKEN = "test-only-token";
    const fetchMock = vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) =>
      new Response(JSON.stringify({ error: { message: "Application does not have permission for this action", type: "OAuthException", code: 10, error_subcode: 123 } }), { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const response = await call("/keywords/keyword-1/search", env, deps, "POST", { confirm: true, searchType: "RECENT" });
      expect(response.status).toBe(424);
      const body = await response.json() as Record<string, unknown>;
      expect(body).toMatchObject({ error: "threads_app_review_required", upstreamStatus: 403, metaErrorCode: 10, metaErrorSubcode: 123,
        metaErrorType: "OAuthException", requiredPermission: "threads_basic,threads_keyword_search", externalSearchStarted: true });
      expect(JSON.stringify(body)).not.toContain("test-only-token");
      expect(JSON.stringify(body)).not.toContain("Application does not have permission");
      const requestUrl = new URL(String(fetchMock.mock.calls[0]?.[0]));
      expect(requestUrl.pathname).toBe("/v1.0/keyword_search");
      expect(requestUrl.searchParams.get("q")).toBe("AI");
      expect(requestUrl.searchParams.get("search_type")).toBe("RECENT");
      expect(requestUrl.searchParams.get("fields")).toBe("id,username,text,timestamp,permalink");
      expect(requestUrl.searchParams.get("limit")).toBe("25");
      const event = db.events.find((item) => item.event_type === "RADAR_SEARCH_FAILED");
      expect(event && JSON.parse(String(event.details_json))).toMatchObject({ searchType: "RECENT", upstreamStatus: 403, error: "threads_app_review_required", metaErrorCode: 10, metaErrorSubcode: 123 });
      expect(String(event?.details_json)).not.toContain("Application does not have permission");
    } finally { vi.unstubAllGlobals(); }
  });

  it("distinguishes an expired token from a missing keyword scope", async () => {
    const { env, deps, db } = setup(true); db.settings.set("radar_enabled", "true"); env.THREADS_ACCESS_TOKEN = "test-only-token";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: "Permissions error", type: "OAuthException", code: 200 } }), { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const permission = await call("/keywords/keyword-1/search", env, deps, "POST", { confirm: true, searchType: "TOP" });
      expect(await permission.json()).toMatchObject({ error: "threads_token_permission_missing", metaErrorCode: 200 });
      vi.unstubAllGlobals();
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Session has expired", type: "OAuthException", code: 190, error_subcode: 463 } }), { status: 401 })));
      const expired = await call("/keywords/keyword-1/search", env, deps, "POST", { confirm: true, searchType: "RECENT" });
      expect(await expired.json()).toMatchObject({ error: "threads_token_expired", metaErrorCode: 190, metaErrorSubcode: 463 });
    } finally { vi.unstubAllGlobals(); }
  });

  it("provides a read-only Threads connection check that confirms basic access only", async () => {
    const { env, deps } = setup(true); env.THREADS_ACCESS_TOKEN = "test-only-token";
    const fetchMock = vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) => new Response(JSON.stringify({ id: "sensitive-user-id", username: "private_handle" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const response = await call("/threads/connection", env, deps);
      const body = await response.json() as Record<string, unknown>;
      expect(body).toMatchObject({ connected: true, tokenValidNow: true, threadsBasic: "confirmed", keywordSearch: "not_checked" });
      expect(JSON.stringify(body)).not.toContain("sensitive-user-id");
      expect(JSON.stringify(body)).not.toContain("private_handle");
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://graph.threads.net/v1.0/me?fields=id");
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ headers: { Authorization: "Bearer test-only-token" } });
    } finally { vi.unstubAllGlobals(); }
  });

  it("reports a successful empty search separately from an API permission failure", async () => {
    const { env, deps, db } = setup(true); db.settings.set("radar_enabled", "true"); env.THREADS_ACCESS_TOKEN = "test-only-token";
    const fetchMock = vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) => new Response(JSON.stringify({ data: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const response = await call("/keywords/keyword-1/search", env, deps, "POST", { confirm: true, searchType: "TOP" });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ count: 0, resultCount: 0, source: "Threads API" });
      expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get("search_type")).toBe("TOP");
    } finally { vi.unstubAllGlobals(); }
  });

  it("classifies Meta server errors as temporary service failures", async () => {
    const { env, deps, db } = setup(true); db.settings.set("radar_enabled", "true"); env.THREADS_ACCESS_TOKEN = "test-only-token";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Temporary failure", code: 2 } }), { status: 503 })));
    try {
      const response = await call("/keywords/keyword-1/search", env, deps, "POST", { confirm: true, searchType: "TOP" });
      expect(response.status).toBe(502);
      expect(await response.json()).toMatchObject({ error: "threads_api_unavailable", upstreamStatus: 503 });
    } finally { vi.unstubAllGlobals(); }
  });

  it("can create a reply draft from supplied search material without publishing", async () => {
    const { env, deps, generateAi, db } = setup(true);
    db.settings.set("engagement_drafts_enabled", "true");
    generateAi.mockResolvedValueOnce(JSON.stringify({ content: "실제 경험을 나눠주셔서 감사합니다. 저도 작은 단위부터 자동화해보는 접근이 오래 유지하기 좋다고 느꼈습니다.", rationale: "개인 관점 추가" }));
    const response = await call("/engagement-drafts", env, deps, "POST", {
      kind: "REPLY", sourceText: "작은 단위부터 AI 자동화를 시작하는 경험을 공유합니다.",
      sourcePermalink: "https://www.threads.com/@author/post/123", point: "저도 작은 자동화부터 시작하면서 운영 리스크를 줄였던 경험이 있습니다.",
    });
    const result = await response.json() as { kind: string; status: string; externalPublish: boolean; content: string };
    expect(response.status).toBe(201);
    expect(result).toMatchObject({ kind: "REPLY", status: "Draft", externalPublish: false });
    expect(result.content).toContain("저도");
    expect(generateAi).toHaveBeenCalledTimes(1);
    expect(db.writes.some((sql) => sql.includes("INSERT INTO candidates"))).toBe(false);
  });

  it("never allows the automatic-reply flag to be enabled", async () => {
    const { env, deps, generateAi } = setup(true);
    const response = await call("/settings", env, deps, "PUT", { autoReplyEnabled: true });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "automatic_replies_not_supported" });
    expect(generateAi).not.toHaveBeenCalled();
  });

  it("overview is read-only and does not call AI", async () => {
    const { env, deps, generateAi } = setup(true);
    const response = await call("/overview", env, deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ drafts: { total: 0, draft: 0, promoted: 0 }, trendItems: 0 });
    expect(generateAi).not.toHaveBeenCalled();
  });

  it("loads safe source-material options without an AI call", async () => {
    const { env, deps, generateAi } = setup(true);
    const response = await call("/sources", env, deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ items: [], withheldCount: 0, aiCalled: false });
    expect(generateAi).not.toHaveBeenCalled();
  });

  it("runs analytics strategy only on explicit request and caches the result", async () => {
    const { env, deps, generateAi } = setup(true);
    generateAi.mockResolvedValueOnce(JSON.stringify({ summary: "표본이 적어 확정하기 어렵습니다.", observations: ["표본 0건"], nextExperiments: ["짧은 실험을 해보세요."], cautions: ["도달을 보장하지 않습니다."] }));
    const first = await call("/analytics/strategy", env, deps, "POST", {});
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ aiCalls: 1, reachPrediction: false });
    expect(generateAi).toHaveBeenCalledTimes(1);
    const cached = await call("/analytics/strategy", env, deps, "POST", {});
    expect(await cached.json()).toMatchObject({ aiCalls: 0, cached: true });
    expect(generateAi).toHaveBeenCalledTimes(1);
  });

  it("prevents concurrent identical prompts from spending a second AI call", async () => {
    const { env, deps, generateAi } = setup(true);
    let release!: (value: string) => void;
    generateAi.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const body = { title: "AI 운영", sourceText: "선택된 재료만 검토하고 사람이 확인 후 다음 단계로 넘기는 운영 흐름이 필요합니다. ".repeat(2) };
    const firstPromise = call("/recommendations", env, deps, "POST", body);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const second = await call("/recommendations", env, deps, "POST", body);
    expect(second.status).toBe(409);
    release(aiReply);
    const first = await firstPromise;
    expect(first.status).toBe(201);
    expect(generateAi).toHaveBeenCalledTimes(1);
  });

  it("returns a safe AI error and preserves submitted source text", async () => {
    const { env, deps, generateAi, db } = setup(true);
    generateAi.mockRejectedValueOnce(new Error("private endpoint key must not be returned"));
    const result = await call("/recommendations", env, deps, "POST", { sourceText: "선택한 원재료만 AI 처리하고 후보 등록 전 사람이 결과를 확인하는 흐름을 만들고 싶습니다. ".repeat(2) });
    expect(result.status).toBe(502);
    const body = await result.text();
    expect(body).toContain("ai_generation_failed");
    expect(body).not.toContain("private endpoint key");
    expect(db.writes.some((sql) => sql.includes("INSERT INTO candidates"))).toBe(false);
  });

  it("creates a cached next-episode suggestion only when requested", async () => {
    const { env, deps, generateAi, db } = setup(true);
    generateAi.mockResolvedValueOnce(JSON.stringify({ title: "작은 자동화부터 검증하기", topic: "AI 활용", angle: "운영 리스크", content: "AI 기능을 한 번에 켜기보다 작은 자동화부터 검증하면 무엇이 바뀌었는지 분명해집니다. 다음 기능을 추가하기 전 로그와 실패 흐름을 먼저 확인해보세요." }));
    const first = await call("/series/series-1/next-recommendation", env, deps, "POST", {});
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ title: "작은 자동화부터 검증하기", aiCalls: 1, candidateCreated: false });
    expect(db.writes.some((sql) => sql.includes("INSERT INTO candidates"))).toBe(false);
    expect(generateAi).toHaveBeenCalledTimes(1);
  });

  it("requires explicit confirmation and deletes one saved result plus only its state events", async () => {
    const { env, deps, db } = setup(true);
    db.trends.set("trend-1", { id: "trend-1", post_text: "개별 삭제 대상", permalink: "https://threads.net/post/1" });
    db.trends.set("trend-2", { id: "trend-2", post_text: "보존 대상", permalink: "https://threads.net/post/2" });
    db.events.push({ event_type: "TREND_STATE_UPDATED", entity_type: "trend_item", entity_id: "trend-1" });
    db.events.push({ event_type: "TREND_STATE_UPDATED", entity_type: "trend_item", entity_id: "trend-2" });
    db.events.push({ event_type: "CANDIDATE_APPROVED", entity_type: "candidate", entity_id: "candidate-1" });
    const missingConfirmation = await call("/trends/trend-1", env, deps, "DELETE", {});
    expect(missingConfirmation.status).toBe(400);
    expect(db.trends.size).toBe(2);
    const deleted = await call("/trends/trend-1", env, deps, "DELETE", { confirm: true });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toMatchObject({ id: "trend-1", deleted: true, deletedCount: 1 });
    expect([...db.trends.keys()]).toEqual(["trend-2"]);
    expect(db.events.some((item) => item.entity_id === "trend-1")).toBe(false);
    expect(db.events.some((item) => item.entity_type === "trend_item" && item.entity_id === "trend-2")).toBe(true);
    expect(db.events.some((item) => item.entity_type === "candidate" && item.entity_id === "candidate-1")).toBe(true);
  });

  it("deletes all saved search results without touching drafts or candidates", async () => {
    const { env, deps, db } = setup(true);
    db.trends.set("trend-1", { id: "trend-1", post_text: "검색 결과" });
    db.trends.set("trend-2", { id: "trend-2", post_text: "다른 검색 결과" });
    db.drafts.set("draft-1", { id: "draft-1", content: "복사된 초안" });
    db.events.push({ event_type: "TREND_STATE_UPDATED", entity_type: "trend_item", entity_id: "trend-1" });
    db.events.push({ event_type: "CANDIDATE_APPROVED", entity_type: "candidate", entity_id: "candidate-1" });
    const deleted = await call("/trends", env, deps, "DELETE", { confirm: true });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toMatchObject({ deleted: true, deletedCount: 2 });
    expect(db.trends.size).toBe(0);
    expect(db.drafts.has("draft-1")).toBe(true);
    expect(db.events.some((item) => item.entity_type === "trend_item")).toBe(false);
    expect(db.events.some((item) => item.entity_type === "candidate")).toBe(true);
  });

  it("returns a safe failure response when the D1 delete transaction fails", async () => {
    const { env, deps, db } = setup(true);
    db.trends.set("trend-1", { id: "trend-1", post_text: "보존되어야 하는 검색 결과" });
    db.failBatch = true;
    const response = await call("/trends/trend-1", env, deps, "DELETE", { confirm: true });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "trend_delete_failed" });
    expect(db.trends.has("trend-1")).toBe(true);
  });

  it("refreshes public sources manually without an AI call and upserts duplicate URLs", async () => {
    const { env, deps, generateAi, db } = setup(true);
    const feed = `<rss><channel><item><title>AI research update</title><description>Public abstract</description><link>https://arxiv.org/abs/2601.12345</link><pubDate>Thu, 15 Oct 2026 12:00:00 GMT</pubDate><category>cs.AI</category></item></channel></rss>`;
    deps.fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/topstories.json")) return Response.json([]);
      if (url.includes("export.arxiv.org")) return new Response(feed);
      return new Response("unavailable", { status: 503 });
    }) as typeof fetch;
    const first = await call("/public-trends/refresh", env, deps, "POST", {});
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ fetchedCount: 1, aiCalled: false, sources: [
      { sourceKey: "hackernews", ok: true }, { sourceKey: "arxiv", ok: true }, { sourceKey: "cloudflare", ok: false },
    ] });
    expect(db.publicTrends.size).toBe(1);
    const second = await call("/public-trends/refresh", env, deps, "POST", {});
    expect(second.status).toBe(200);
    expect(db.publicTrends.size).toBe(1);
    expect(await second.json()).toMatchObject({ sources: [{ sourceKey: "hackernews", ok: true },
      { sourceKey: "arxiv", ok: false, reason: "rate_limit_cooldown" }, { sourceKey: "cloudflare", ok: false }] });
    expect((deps.fetcher as ReturnType<typeof vi.fn>).mock.calls.filter(([input]) => String(input).includes("arxiv.org"))).toHaveLength(1);
    expect(generateAi).not.toHaveBeenCalled();
  });

  it("lists cached public trends without inference and creates a source-linked editable draft only on request", async () => {
    const { env, deps, generateAi, db } = setup(true);
    db.publicTrends.set("trend-ai-1", { id: "trend-ai-1", source_key: "arxiv", category: "AI", title: "A new AI paper",
      description: "A short public abstract.", permalink: "https://arxiv.org/abs/2601.12345", published_at_utc: "2026-10-15T12:00:00.000Z", fetched_at_utc: "2026-10-15T12:01:00.000Z" });
    const listing = await call("/public-trends?category=AI&source=arxiv", env, deps);
    expect(listing.status).toBe(200);
    expect(await listing.json()).toMatchObject({ aiCalled: false, items: [{ id: "trend-ai-1", source_key: "arxiv" }] });
    expect(generateAi).not.toHaveBeenCalled();

    generateAi.mockResolvedValueOnce(JSON.stringify({ title: "새 AI 연구가 던지는 질문", topic: "AI 트렌드",
      content: "AI 연구를 볼 때 성능 수치만큼 중요한 건 어떤 문제를 풀려는지입니다. 원문에서 방법과 한계를 확인해 보세요. https://arxiv.org/abs/2601.12345",
      rationale: "원문 결과를 단정하지 않고 개발 관점을 제시" }));
    const missingConfirmation = await call("/public-trends/trend-ai-1/draft", env, deps, "POST", {});
    expect(missingConfirmation.status).toBe(400);
    expect(generateAi).not.toHaveBeenCalled();
    const draftResponse = await call("/public-trends/trend-ai-1/draft", env, deps, "POST", { confirm: true });
    expect(draftResponse.status).toBe(201);
    expect(await draftResponse.json()).toMatchObject({ title: "새 AI 연구가 던지는 질문", status: "Draft", externalPublish: false,
      sourcePermalink: "https://arxiv.org/abs/2601.12345", aiCalls: 1 });
    expect(generateAi).toHaveBeenCalledTimes(1);
    expect([...db.drafts.values()][0]).toMatchObject({ kind: "POST", status: "Draft", source_permalink: "https://arxiv.org/abs/2601.12345" });
    expect([...db.drafts.values()][0]?.source_text).toContain("원문 링크: https://arxiv.org/abs/2601.12345");
  });

  it("does not automatically switch providers when a public-trend draft generation fails", async () => {
    const { env, deps, generateAi, db } = setup(true);
    db.publicTrends.set("trend-ai-2", { id: "trend-ai-2", source_key: "arxiv", category: "AI", title: "A new AI paper",
      description: "A short public abstract.", permalink: "https://arxiv.org/abs/2601.12346", published_at_utc: null, fetched_at_utc: "2026-10-15T12:01:00.000Z" });
    const fallback = vi.fn(async () => "should not be used");
    deps.generateFallbackAi = fallback;
    generateAi.mockRejectedValueOnce(new Error("selected provider unavailable"));

    const response = await call("/public-trends/trend-ai-2/draft", env, deps, "POST", { confirm: true });

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: "ai_generation_failed" });
    expect(generateAi).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
    expect(db.drafts.size).toBe(0);
  });
});
