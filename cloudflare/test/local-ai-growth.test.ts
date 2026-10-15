import { describe, expect, it } from "vitest";
import { LocalAiJobFailedError, LocalAiPendingError, queueGrowthStudioAi } from "../src/local-ai";

type Row = Record<string, unknown>;

class Statement {
  private values: unknown[] = [];
  constructor(private readonly db: TestDatabase, private readonly sql: string) {}
  bind(...values: unknown[]): this { this.values = values; return this; }
  async first<T>(): Promise<T | null> { return this.db.first(this.sql, this.values) as T | null; }
  async all<T>(): Promise<D1Result<T>> { return { results: this.db.all(this.sql) as T[], success: true, meta: {} } as D1Result<T>; }
  async run<T>(): Promise<D1Result<T>> { return this.db.run(this.sql) as D1Result<T>; }
}

class TestDatabase {
  constructor(private readonly existingStatus: "COMPLETED" | "PENDING" | "FAILED") {}
  prepare(sql: string): Statement { return new Statement(this, sql); }

  first(sql: string, values: unknown[]): Row | null {
    if (sql.includes("FROM system_settings")) {
      const settings: Record<string, string> = {
        local_ai_enabled: "true", local_ai_growth_enabled: "true", local_ai_mode: "DIRECT",
        local_ai_selected_model: "gemma4:31b", local_ai_active_agent_id: "agent-test-12345678", blocked_terms: "[]",
      };
      const value = settings[String(values[0])];
      return value ? { setting_value: value } : null;
    }
    if (sql.includes("COUNT(*) AS count") && sql.includes("local_ai_jobs")) return { count: 0 };
    if (sql.includes("WHERE idempotency_key=?")) {
      return { id: "growth-job-existing", model_id: "gemma4:31b", status: this.existingStatus };
    }
    if (sql.includes("SELECT result_text FROM local_ai_jobs")) return { result_text: "{\"recommendations\":[]}" };
    if (sql.includes("SELECT error_code,error_message,retryable FROM local_ai_jobs")) {
      return { error_code: "OLLAMA_UNAVAILABLE", error_message: "Ollama is unavailable.", retryable: 1 };
    }
    return null;
  }

  all(sql: string): Row[] {
    if (sql.includes("FROM local_ai_agent_models")) return [{ model_id: "gemma4:31b", size_bytes: 16_000_000_000, modified_at_utc: null }];
    return [];
  }

  run(sql: string): D1Result {
    if (sql.includes("INSERT INTO local_ai_jobs") && this.existingStatus !== "PENDING") {
      throw new Error("UNIQUE constraint failed: local_ai_jobs.idempotency_key");
    }
    return { success: true, meta: { changes: 1 } } as D1Result;
  }
}

function env(status: "COMPLETED" | "PENDING" | "FAILED") {
  return { DB: new TestDatabase(status) as unknown as D1Database } as Parameters<typeof queueGrowthStudioAi>[0];
}

describe("Growth Studio Local AI job retries", () => {
  it("returns the completed idempotent job result instead of reporting it pending again", async () => {
    await expect(queueGrowthStudioAi(env("COMPLETED"), "GROWTH_RECOMMEND", "test prompt", 100))
      .resolves.toBe("{\"recommendations\":[]}");
  });

  it("continues polling only while an idempotent job is pending", async () => {
    await expect(queueGrowthStudioAi(env("PENDING"), "GROWTH_RECOMMEND", "test prompt", 100))
      .rejects.toBeInstanceOf(LocalAiPendingError);
  });

  it("surfaces a failed idempotent job instead of queueing or polling it forever", async () => {
    await expect(queueGrowthStudioAi(env("FAILED"), "GROWTH_RECOMMEND", "test prompt", 100))
      .rejects.toMatchObject<Partial<LocalAiJobFailedError>>({ code: "OLLAMA_UNAVAILABLE", retryable: true });
  });
});
