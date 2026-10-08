import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error Node 24 SQLite is used for migration validation, not by the Worker runtime.
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error Filesystem access is restricted to test fixtures.
import { readFile } from "node:fs/promises";

const files = [
  "0001_initial.sql", "0002_content_operations.sql", "0003_inbox_prompts_auth.sql", "0004_collection_defaults.sql",
  "0005_zero_touch_gap_filler.sql", "0006_publish_retries.sql", "0007_threads_writing_v2.sql", "0008_ai_providers.sql", "0009_safety_overrides.sql", "0010_ai_provider_observability.sql", "0011_oracle_self_hosted_cleanup.sql",
];

describe("additive D1 migrations", () => {
  const databases: Array<{ close(): void }> = [];
  afterEach(() => { for (const database of databases.splice(0)) database.close(); });

  it("builds a new database in order and creates the safety audit and reservation guard", async () => {
    const database = new DatabaseSync(":memory:"); databases.push(database);
    for (const file of files) database.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row: any) => row.name);
    expect(tables).toContain("safety_overrides");
    expect(database.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='candidate_reservation_update'").get()).toBeTruthy();
    const usageColumns = database.prepare("PRAGMA table_info(ai_usage)").all().map((row: any) => row.name);
    expect(usageColumns).toEqual(expect.arrayContaining(["requested_provider", "actual_provider", "duration_ms", "fallback_used"]));
    expect(database.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
  });

  it("upgrades existing candidate rows without deleting them", async () => {
    const database = new DatabaseSync(":memory:"); databases.push(database);
    database.exec(await readFile(new URL("../migrations/0001_initial.sql", import.meta.url), "utf8"));
    database.prepare("INSERT INTO ai_usage(id,usage_date,model,purpose,created_at_utc) VALUES('old-usage','2026-10-01','old-model','WRITE',?)")
      .run(new Date().toISOString());
    database.prepare(`INSERT INTO candidates(id,topic,content,scheduled_at_utc,status,risk,content_score,privacy_score,
      source_activity_ids,generation_type,parent_candidate_ids,created_at_utc,updated_at_utc,last_publish_result)
      VALUES('existing','saved','existing content',?,'Pending','Safe',80,0,'[]','Original','[]',?,?,NULL)`)
      .run(new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
    for (const file of files.slice(1)) database.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    expect(database.prepare("SELECT id,status,title FROM candidates WHERE id='existing'").get()).toMatchObject({ id: "existing", status: "Pending", title: "saved" });
    expect(database.prepare("SELECT requested_provider,actual_provider,duration_ms,fallback_used FROM ai_usage WHERE id='old-usage'").get())
      .toMatchObject({ requested_provider: "CLOUDFLARE_WORKERS_AI", actual_provider: "CLOUDFLARE_WORKERS_AI", duration_ms: null, fallback_used: 0 });
  });

  it("removes old Cloud Run settings while retaining AI usage history", async () => {
    const database = new DatabaseSync(":memory:"); databases.push(database);
    for (const file of files.slice(0, -1)) database.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    database.prepare("INSERT OR REPLACE INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES(?,?,?)")
      .run("ai_provider", "CLOUD_RUN", new Date().toISOString());
    database.prepare("INSERT OR REPLACE INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES(?,?,?)")
      .run("ai_model", "GEMMA_4_E2B", new Date().toISOString());
    for (const key of ["cloud_run_gemma_endpoint", "cloud_run_qwen_endpoint"]) {
      database.prepare("INSERT OR REPLACE INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES(?,?,?)")
        .run(key, "https://retired.example.test", new Date().toISOString());
    }
    database.prepare("INSERT INTO ai_usage(id,usage_date,model,purpose,created_at_utc) VALUES(?,?,?,?,?)")
      .run("cloud-run-history", "2026-10-01", "GEMMA_4_E2B", "WRITE", new Date().toISOString());
    database.prepare("UPDATE ai_usage SET provider='CLOUD_RUN',requested_provider='CLOUD_RUN',actual_provider='CLOUD_RUN' WHERE id=?")
      .run("cloud-run-history");

    database.exec(await readFile(new URL(`../migrations/${files.at(-1)}`, import.meta.url), "utf8"));

    expect(database.prepare("SELECT setting_value FROM system_settings WHERE setting_key='ai_provider'").get())
      .toMatchObject({ setting_value: "CLOUDFLARE_WORKERS_AI" });
    expect(database.prepare("SELECT setting_value FROM system_settings WHERE setting_key='ai_model'").get()).toBeUndefined();
    expect(database.prepare("SELECT COUNT(*) count FROM system_settings WHERE setting_key LIKE 'cloud_run_%'").get())
      .toMatchObject({ count: 0 });
    expect(database.prepare("SELECT provider,requested_provider,actual_provider FROM ai_usage WHERE id='cloud-run-history'").get())
      .toMatchObject({ provider: "CLOUD_RUN", requested_provider: "CLOUD_RUN", actual_provider: "CLOUD_RUN" });
  });

  it("rolls back a candidate change when its slot is already reserved", async () => {
    const database = new DatabaseSync(":memory:"); databases.push(database);
    for (const file of files) database.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    const now = new Date().toISOString(); const slot = new Date(Date.now() + 3600000).toISOString();
    const add = database.prepare(`INSERT INTO candidates(id,topic,content,scheduled_at_utc,status,risk,content_score,privacy_score,
      source_activity_ids,generation_type,parent_candidate_ids,created_at_utc,updated_at_utc)
      VALUES(?,?,?,?,'Pending','Safe',80,0,'[]','Original','[]',?,?)`);
    add.run("one", "one", "content one", slot, now, now); add.run("two", "two", "content two", slot, now, now);
    database.prepare("UPDATE candidates SET status='Approved' WHERE id='two'").run();
    expect(() => database.prepare("UPDATE candidates SET status='Approved' WHERE id='one'").run()).toThrow();
    expect(database.prepare("SELECT status FROM candidates WHERE id='one'").get()).toMatchObject({ status: "Pending" });
    expect(database.prepare("SELECT COUNT(*) count FROM schedule_reservations WHERE slot_utc=?").get(slot)).toMatchObject({ count: 1 });
  });
});
