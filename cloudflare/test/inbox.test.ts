import { describe, expect, it, vi } from "vitest";
import { sanitize } from "../src/core";
import worker from "../src/index";

type Row = Record<string, unknown>;

class FakeStatement {
  private values: unknown[] = [];
  constructor(private readonly db: FakeDatabase, private readonly sql: string) {}
  bind(...values: unknown[]): this { this.values = values; return this; }
  async first<T>(): Promise<T | null> {
    if (this.sql.includes("FROM content_inputs WHERE content_hash=?")) return this.db.hashRow as T | null;
    if (this.sql.includes("FROM content_inputs WHERE id=?")) return this.db.inputRow as T | null;
    return null;
  }
  async all<T>(): Promise<D1Result<T>> { return { results: [], success: true, meta: {} } as unknown as D1Result<T>; }
  async run<T>(): Promise<D1Result<T>> {
    this.db.writes.push({ sql: this.sql, values: this.values });
    return { success: true, meta: { changes: 1 } } as D1Result<T>;
  }
}

class FakeDatabase {
  hashRow: Row | null = null;
  inputRow: Row | null = null;
  writes: Array<{ sql: string; values: unknown[] }> = [];
  prepare(sql: string): FakeStatement { return new FakeStatement(this, sql); }
}

function contentInput(overrides: Row = {}): Row {
  return {
    id: "input-1", title: "AI 비용 관리", raw_content: "필요한 원재료만 선택해 AI를 실행하면 비용을 아끼면서 결과 품질에 집중할 수 있다.",
    source_type: "Manual", content_type: "Learning", instructions: null, processing_mode: "Threads",
    processing_status: "New", content_hash: "hash-1", privacy_score: 0, risk: "Safe", privacy_reasons: "[]",
    last_error: "previous error", created_at_utc: "2026-10-06T00:00:00.000Z", updated_at_utc: "2026-10-06T00:00:00.000Z",
    deleted_at_utc: null, source_id: null, tags_json: "[]", metadata_json: "{}", selected_at_utc: null,
    processed_at_utc: null, candidate_count: 0,
    ...overrides,
  };
}

function testEnv(db: FakeDatabase, aiRun = vi.fn(async () => ({}))): Record<string, unknown> {
  return {
    DB: db as unknown as D1Database,
    AI: { run: aiRun },
    ADMIN_KEY: "local-test-key",
    COLLECTOR_KEY: "collector-test-key",
    PUBLISH_MODE: "DRY_RUN",
    AI_MODEL: "test-model",
  };
}

async function post(path: string, env: Record<string, unknown>, body: unknown): Promise<Response> {
  const request = new Request(`https://socialai.example${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-SocialAI-Key": "local-test-key" },
    body: JSON.stringify(body),
  });
  return worker.fetch(request, env as never, { waitUntil: vi.fn() } as never);
}

describe("Inbox safeguards", () => {
  it("restores a soft-deleted duplicate in place without resetting candidate_count", async () => {
    const db = new FakeDatabase();
    db.hashRow = { id: "input-existing", processing_status: "Processed", deleted_at_utc: "2026-10-01T00:00:00.000Z" };
    const response = await post("/api/content-inputs", testEnv(db), {
      title: "최신 제목", content: "---\nsource: ChatGPT\ntype: Learning\ntitle: 원래 제목\ntags: [AI, 비용]\n---\n필요한 글만 골라 처리하고 실제 반영 전 결과를 확인한다.",
      sourceType: "ChatGPT", sourceId: "conversation-42", contentType: "Learning", mode: "Threads",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ duplicate: false, restored: true, processingStatus: "New", aiCalled: false });
    const restore = db.writes.find((write) => write.sql.includes("UPDATE content_inputs"));
    expect(restore?.sql).toContain("processing_status='New'");
    expect(restore?.sql).toContain("selected_at_utc=NULL");
    expect(restore?.sql).toContain("processed_at_utc=NULL");
    expect(restore?.sql).toContain("last_error=NULL");
    expect(restore?.sql).not.toContain("candidate_count=");
    expect(restore?.values).toContain("최신 제목");
    expect(restore?.values).toContain("conversation-42");
    const event = db.writes.find((write) => write.sql.includes("INSERT INTO system_events"));
    expect(event?.values[1]).toBe("INBOX_REREGISTERED");
  });

  it("creates a direct Pending candidate without invoking AI", async () => {
    const db = new FakeDatabase();
    db.inputRow = contentInput();
    const aiRun = vi.fn(async () => ({ response: "must not be called" }));
    const response = await post("/api/inbox/input-1/direct-candidate", testEnv(db, aiRun), {});
    const payload = await response.json() as { candidate?: { status: string; content: string } };

    expect(response.status).toBe(201);
    expect(payload.candidate?.status).toBe("Pending");
    expect(payload.candidate?.content).toBe(db.inputRow.raw_content);
    expect(aiRun).not.toHaveBeenCalled();
    expect(db.writes.some((write) => write.sql.includes("INSERT INTO ai_usage"))).toBe(false);
    const insert = db.writes.find((write) => write.sql.includes("INSERT INTO candidates"));
    expect(insert?.values[10]).toBe("Pending");
    expect(db.writes.some((write) => write.values[1] === "INBOX_DIRECT_CANDIDATE")).toBe(true);
  });

  it("keeps safe over-limit source text as a NeedsReview candidate instead of rejecting it", async () => {
    const db = new FakeDatabase();
    const longContent = "기술을 직접 적용해 보고 알게 된 점을 기록했다. ".repeat(35);
    db.inputRow = contentInput({ raw_content: longContent });
    const aiRun = vi.fn(async () => ({}));
    const response = await post("/api/inbox/input-1/direct-candidate", testEnv(db, aiRun), {});
    const payload = await response.json() as { candidate?: { content: string; needsReview: boolean } };

    expect(response.status).toBe(201);
    expect(payload.candidate?.content).toBe(sanitize(longContent).sanitizedContent);
    expect(payload.candidate?.needsReview).toBe(true);
    const insert = db.writes.find((write) => write.sql.includes("INSERT INTO candidates"));
    expect(insert?.values[26]).toBe(1);
    expect(aiRun).not.toHaveBeenCalled();
  });
});
