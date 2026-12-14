import { describe, expect, it } from "vitest";
import { __resetOverlay, maintainTokens, withStoredTokens, type TokenEnv } from "../src/token-store";

function fakeDb(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const db = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) { args = values; return stmt; },
        async first() {
          const key = sql.includes("'token_health'") ? "token_health" : String(args[0]);
          return store.has(key) ? { setting_value: store.get(key) } : null;
        },
        async run() { store.set(String(args[0]), String(args[1])); return { meta: { changes: 1 } }; },
      };
      return stmt;
    },
  };
  return { db: db as unknown as D1Database, store };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

describe("token maintenance", () => {
  it("refreshes Threads token and overlays it while the secret is unchanged", async () => {
    const { db } = fakeDb();
    const env: TokenEnv = { DB: db, PERSONAL_API_KEY: "k", THREADS_ACCESS_TOKEN: "old" };
    const calls: string[] = [];
    await maintainTokens(env, async () => {}, async (url) => { calls.push(url); return json({ access_token: "new", expires_in: 5184000 }); });
    expect(calls[0]).toContain("th_refresh_token");
    expect((await withStoredTokens(env)).THREADS_ACCESS_TOKEN).toBe("new");
    const rotated = { ...env, THREADS_ACCESS_TOKEN: "replaced-secret" };
    expect((await maintainTokensOverlayFresh(rotated)).THREADS_ACCESS_TOKEN).toBe("replaced-secret");
  });

  it("notifies reconnect when Threads token is expired", async () => {
    const { db } = fakeDb();
    const notes: string[] = [];
    const health = await maintainTokens({ DB: db, PERSONAL_API_KEY: "k", THREADS_ACCESS_TOKEN: "dead" }, async (_k, title) => { notes.push(title); },
      async () => json({ error: { code: 190, message: "Session has expired" } }, 400));
    expect(notes).toContain("Threads 재연결 필요");
    expect(health[0]?.ok).toBe(false);
  });

  it("exchanges IG user token for the matching page token", async () => {
    const { db } = fakeDb({ instagram_user_id: "17841413154382621" });
    const env: TokenEnv = { DB: db, PERSONAL_API_KEY: "k", INSTAGRAM_ACCESS_TOKEN: "user" };
    await maintainTokens(env, async () => {}, async () => json({ data: [
      { access_token: "other", instagram_business_account: { id: "1" } },
      { access_token: "page", instagram_business_account: { id: "17841413154382621" } }] }));
    expect((await maintainTokensOverlayFresh(env)).INSTAGRAM_ACCESS_TOKEN).toBe("page");
  });
});

async function maintainTokensOverlayFresh(env: TokenEnv) { __resetOverlay(); return withStoredTokens(env); }
