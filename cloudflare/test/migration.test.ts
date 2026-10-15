import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error Node 24 SQLite is used for migration validation, not by the Worker runtime.
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error Filesystem access is restricted to test fixtures.
import { readFile } from "node:fs/promises";

const files = [
  "0001_initial.sql", "0002_content_operations.sql", "0003_inbox_prompts_auth.sql", "0004_collection_defaults.sql",
  "0005_zero_touch_gap_filler.sql", "0006_publish_retries.sql", "0007_threads_writing_v2.sql", "0008_ai_providers.sql", "0009_safety_overrides.sql",
  "0010_ai_provider_observability.sql", "0010_growth_studio.sql", "0012_google_cloud_run_ai.sql", "0013_local_ai_agent.sql",
  "0014_disable_cloud_run_provider.sql",
  "0015_local_ai_model_catalog.sql",
  "0016_local_ai_job_agent_target.sql",
];

describe("additive D1 migrations", () => {
  const databases: Array<{ close(): void }> = [];
  afterEach(() => { for (const database of databases.splice(0)) database.close(); });

  it("builds a new database in order and creates the safety audit and reservation guard", async () => {
    const database = new DatabaseSync(":memory:"); databases.push(database);
    for (const file of files) database.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row: any) => row.name);
    expect(tables).toContain("safety_overrides");
    const aiColumns = database.prepare("PRAGMA table_info(ai_usage)").all().map((row: any) => row.name);
    expect(aiColumns).toContain("requested_provider");
    expect(aiColumns).toContain("usage_month");
    expect(aiColumns).toContain("reservation_state");
    expect(tables).toContain("growth_settings");
    expect(tables).toContain("local_ai_jobs");
    expect(database.prepare("PRAGMA table_info(local_ai_jobs)").all().map((row: any) => row.name)).toContain("retryable");
    expect(tables).toContain("local_ai_benchmarks");
    expect(database.prepare("PRAGMA table_info(local_ai_agents)").all().map((row: any) => row.name)).toContain("runtime_ready");
    expect(database.prepare("SELECT setting_value FROM system_settings WHERE setting_key='local_ai_enabled'").get()).toMatchObject({ setting_value: "false" });
    expect(database.prepare("SELECT generation_enabled FROM local_ai_model_metadata WHERE model_id='nomic-embed-text:latest'").get()).toMatchObject({ generation_enabled: 0 });
    expect(database.prepare("SELECT grade,auto_select FROM local_ai_model_metadata WHERE model_id='qwen3.5:27b'").get())
      .toMatchObject({ grade: "최고급 · 미검증", auto_select: 0 });
    expect(database.prepare("SELECT generation_enabled,auto_select FROM local_ai_model_metadata WHERE model_id='gpt-oss:20b'").get())
      .toMatchObject({ generation_enabled: 1, auto_select: 0 });
    expect(database.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='candidate_reservation_update'").get()).toBeTruthy();
    expect(database.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
  });

  it("upgrades existing candidate rows without deleting them", async () => {
    const database = new DatabaseSync(":memory:"); databases.push(database);
    database.exec(await readFile(new URL("../migrations/0001_initial.sql", import.meta.url), "utf8"));
    database.prepare(`INSERT INTO candidates(id,topic,content,scheduled_at_utc,status,risk,content_score,privacy_score,
      source_activity_ids,generation_type,parent_candidate_ids,created_at_utc,updated_at_utc,last_publish_result)
      VALUES('existing','saved','existing content',?,'Pending','Safe',80,0,'[]','Original','[]',?,?,NULL)`)
      .run(new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
    for (const file of files.slice(1)) database.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    expect(database.prepare("SELECT id,status,title FROM candidates WHERE id='existing'").get()).toMatchObject({ id: "existing", status: "Pending", title: "saved" });
  });

  it("adds Local AI tables without changing existing provider or growth settings", async () => {
    const database = new DatabaseSync(":memory:"); databases.push(database);
    for (const file of files.slice(0, files.indexOf("0013_local_ai_agent.sql"))) database.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    database.prepare("UPDATE system_settings SET setting_value='SELF_HOSTED' WHERE setting_key='ai_provider'").run();
    database.prepare("INSERT INTO growth_settings(setting_key,setting_value,updated_at_utc) VALUES('enabled','true',CURRENT_TIMESTAMP)").run();
    database.exec(await readFile(new URL("../migrations/0013_local_ai_agent.sql", import.meta.url), "utf8"));
    expect(database.prepare("SELECT setting_value FROM system_settings WHERE setting_key='ai_provider'").get()).toMatchObject({ setting_value: "SELF_HOSTED" });
    expect(database.prepare("SELECT setting_value FROM growth_settings WHERE setting_key='enabled'").get()).toMatchObject({ setting_value: "true" });
    expect(database.prepare("SELECT setting_value FROM system_settings WHERE setting_key='local_ai_enabled'").get()).toMatchObject({ setting_value: "false" });
  });

  it("retires Cloud Run settings and selection without deleting AI history", async () => {
    const database = new DatabaseSync(":memory:"); databases.push(database);
    for (const file of files.slice(0, files.indexOf("0014_disable_cloud_run_provider.sql"))) database.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    database.prepare("UPDATE system_settings SET setting_value='GOOGLE_CLOUD_RUN' WHERE setting_key='ai_provider'").run();
    database.prepare("UPDATE system_settings SET setting_value='gemma-4-e2b' WHERE setting_key='ai_model'").run();
    database.prepare("INSERT INTO ai_usage(id,usage_date,model,purpose,created_at_utc,provider,success,usage_month) VALUES('old','2026-10-15','gemma-4-e2b','test',CURRENT_TIMESTAMP,'GOOGLE_CLOUD_RUN',1,'2026-10')").run();
    database.exec(await readFile(new URL("../migrations/0014_disable_cloud_run_provider.sql", import.meta.url), "utf8"));
    expect(database.prepare("SELECT setting_value FROM system_settings WHERE setting_key='ai_provider'").get()).toMatchObject({ setting_value: "CLOUDFLARE_WORKERS_AI" });
    expect(database.prepare("SELECT setting_value FROM system_settings WHERE setting_key='ai_model'").get()).toMatchObject({ setting_value: "@cf/meta/llama-3.2-3b-instruct" });
    expect(database.prepare("SELECT COUNT(*) count FROM system_settings WHERE setting_key LIKE 'google_cloud_run_%'").get()).toMatchObject({ count: 0 });
    expect(database.prepare("SELECT id,provider FROM ai_usage WHERE id='old'").get()).toMatchObject({ id: "old", provider: "GOOGLE_CLOUD_RUN" });
  });

  it("adds Agent targeting without changing jobs already in the queue", async () => {
    const database = new DatabaseSync(":memory:"); databases.push(database);
    for (const file of files.slice(0, files.indexOf("0016_local_ai_job_agent_target.sql"))) {
      database.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    }
    const now = new Date().toISOString();
    database.prepare(`INSERT INTO local_ai_jobs(id,job_type,action,model_id,prompt,max_tokens,temperature,status,attempts,max_attempts,
      available_at_utc,created_at_utc,updated_at_utc) VALUES('old-job','TEST','TEST','gemma4:26b','source',8,.4,'PENDING',0,3,?,?,?)`)
      .run(now, now, now);
    database.exec(await readFile(new URL("../migrations/0016_local_ai_job_agent_target.sql", import.meta.url), "utf8"));
    expect(database.prepare("SELECT id,status,target_agent_id FROM local_ai_jobs WHERE id='old-job'").get())
      .toMatchObject({ id: "old-job", status: "PENDING", target_agent_id: null });
    expect(database.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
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
