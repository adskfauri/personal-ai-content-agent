// Keeps platform access tokens alive without manual renewal.
// - Threads: long-lived tokens last 60 days; refreshed weekly via th_refresh_token.
// - Instagram (Facebook Login): the 60-day user token is exchanged once for a Page token, which does not expire.
// Refreshed tokens are stored AES-GCM encrypted in system_settings (key derived from PERSONAL_API_KEY).
// A token is only used while the Worker secret it came from is unchanged, so updating the secret always wins.
import { INSTAGRAM_GRAPH } from "./instagram";

export type TokenName = "THREADS_ACCESS_TOKEN" | "INSTAGRAM_ACCESS_TOKEN" | "INSTAGRAM2_ACCESS_TOKEN";
export interface TokenEnv {
  DB: D1Database; PERSONAL_API_KEY?: string;
  THREADS_ACCESS_TOKEN?: string; INSTAGRAM_ACCESS_TOKEN?: string; INSTAGRAM2_ACCESS_TOKEN?: string;
}
interface StoredRecord { iv: string; data: string; sourceHash: string; kind: "threads_long_lived" | "ig_page"; expiresAtUtc: string | null; refreshedAtUtc: string; }
export interface TokenHealth { name: TokenName; ok: boolean; kind: string | null; expiresAtUtc: string | null; lastError: string | null; checkedAtUtc: string; }

const THREADS_REFRESH_URL = "https://graph.threads.net/refresh_access_token";
const THREADS_REFRESH_EVERY_MS = 7 * 86400000;
const RETRY_AFTER_FAILURE_MS = 6 * 3600000;
export const TOKEN_WARN_DAYS = 14;

export function cleanToken(value: string | undefined): string {
  return (value ?? "").trim().replace(/^Bearer\s+/i, "").replace(/^["']|["']$/g, "").trim();
}

const b64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function aesKey(env: TokenEnv): Promise<CryptoKey | null> {
  if (!env.PERSONAL_API_KEY) return null;
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`socialai-token-store:${env.PERSONAL_API_KEY}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** The Worker secret a stored token was derived from. INSTAGRAM2 falls back to INSTAGRAM like the crosspost publisher. */
function sourceToken(env: TokenEnv, name: TokenName): string {
  if (name === "INSTAGRAM2_ACCESS_TOKEN") return cleanToken(env.INSTAGRAM2_ACCESS_TOKEN) || cleanToken(env.INSTAGRAM_ACCESS_TOKEN);
  return cleanToken(env[name]);
}

async function readRecord(env: TokenEnv, name: TokenName): Promise<StoredRecord | null> {
  const row = await env.DB.prepare("SELECT setting_value FROM system_settings WHERE setting_key=?").bind(`token_store:${name}`).first<{ setting_value: string }>();
  if (!row?.setting_value) return null;
  try { return JSON.parse(row.setting_value) as StoredRecord; } catch { return null; }
}

async function putSetting(env: TokenEnv, key: string, value: string): Promise<void> {
  await env.DB.prepare(`INSERT INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES(?,?,?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at_utc=excluded.updated_at_utc`).bind(key, value, new Date().toISOString()).run();
}

async function saveToken(env: TokenEnv, name: TokenName, token: string, kind: StoredRecord["kind"], expiresAtUtc: string | null): Promise<void> {
  const key = await aesKey(env); if (!key) return;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token));
  const record: StoredRecord = { iv: b64(iv), data: b64(data), sourceHash: await sha256Hex(sourceToken(env, name)), kind, expiresAtUtc, refreshedAtUtc: new Date().toISOString() };
  await putSetting(env, `token_store:${name}`, JSON.stringify(record));
  overlayCache = null;
}

async function decryptRecord(env: TokenEnv, record: StoredRecord): Promise<string | null> {
  const key = await aesKey(env); if (!key) return null;
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(record.iv) }, key, unb64(record.data))); } catch { return null; }
}

/** Returns the stored token for `name` if it was derived from the current Worker secret. */
async function currentStored(env: TokenEnv, name: TokenName): Promise<{ token: string; record: StoredRecord } | null> {
  const source = sourceToken(env, name); if (!source) return null;
  const record = await readRecord(env, name);
  if (!record || record.sourceHash !== await sha256Hex(source)) return null;
  const token = await decryptRecord(env, record);
  return token ? { token, record } : null;
}

let overlayCache: { at: number; tokens: Partial<Record<TokenName, string>> } | null = null;
const NAMES: TokenName[] = ["THREADS_ACCESS_TOKEN", "INSTAGRAM_ACCESS_TOKEN", "INSTAGRAM2_ACCESS_TOKEN"];

/** Env copy whose token fields use the refreshed/page tokens when available. Safe to call per request. */
export async function withStoredTokens<E extends TokenEnv>(env: E): Promise<E> {
  try {
    if (!overlayCache || Date.now() - overlayCache.at > 60000) {
      const tokens: Partial<Record<TokenName, string>> = {};
      for (const name of NAMES) { const stored = await currentStored(env, name); if (stored) tokens[name] = stored.token; }
      overlayCache = { at: Date.now(), tokens };
    }
    return Object.keys(overlayCache.tokens).length ? { ...env, ...overlayCache.tokens } : env;
  } catch (error) {
    console.warn("Token overlay failed", error instanceof Error ? error.message : String(error));
    return env;
  }
}

async function readHealth(env: TokenEnv): Promise<Partial<Record<TokenName, TokenHealth & { lastAttemptAtUtc?: string }>>> {
  const row = await env.DB.prepare("SELECT setting_value FROM system_settings WHERE setting_key='token_health'").first<{ setting_value: string }>();
  try { return row?.setting_value ? JSON.parse(row.setting_value) : {}; } catch { return {}; }
}

export async function tokenHealth(env: TokenEnv): Promise<TokenHealth[]> {
  return Object.values(await readHealth(env)).filter((item): item is TokenHealth => Boolean(item));
}

function graphError(payload: unknown, status: number): string {
  const error = (payload as { error?: { message?: string; code?: number } } | null)?.error;
  return error ? `HTTP ${status} · code ${error.code ?? "?"} · ${String(error.message ?? "").slice(0, 160)}` : `HTTP ${status}`;
}
export const isAuthExpiredError = (message: string | null | undefined) => Boolean(message && /code 190\b|OAuthException|expired|Session has expired/i.test(message));

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
type Notifier = (key: string, title: string, body: string) => Promise<void>;

/** Hourly maintenance: refresh Threads weekly, exchange IG user tokens for page tokens, warn before expiry. */
export async function maintainTokens(env: TokenEnv, notify: Notifier, fetcher: Fetcher = (input, init) => fetch(input, init), now = new Date()): Promise<TokenHealth[]> {
  const health = await readHealth(env);
  const day = new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
  const due = (name: TokenName) => { const last = health[name]?.lastAttemptAtUtc; return !last || health[name]?.ok || now.getTime() - Date.parse(last) >= RETRY_AFTER_FAILURE_MS; };
  const record = (name: TokenName, ok: boolean, kind: string | null, expiresAtUtc: string | null, lastError: string | null) => {
    health[name] = { name, ok, kind, expiresAtUtc, lastError, checkedAtUtc: now.toISOString(), lastAttemptAtUtc: now.toISOString() };
  };

  // Threads
  const threadsSource = sourceToken(env, "THREADS_ACCESS_TOKEN");
  if (threadsSource && due("THREADS_ACCESS_TOKEN")) {
    const stored = await currentStored(env, "THREADS_ACCESS_TOKEN");
    const age = stored ? now.getTime() - Date.parse(stored.record.refreshedAtUtc) : Infinity;
    if (age >= THREADS_REFRESH_EVERY_MS) {
      const current = stored?.token ?? threadsSource;
      const url = `${THREADS_REFRESH_URL}?grant_type=th_refresh_token&access_token=${encodeURIComponent(current)}`;
      try {
        const response = await fetcher(url, { headers: { accept: "application/json" } });
        const payload = await response.json().catch(() => null) as { access_token?: string; expires_in?: number } | null;
        if (response.ok && payload?.access_token) {
          const expiresAtUtc = payload.expires_in ? new Date(now.getTime() + payload.expires_in * 1000).toISOString() : null;
          await saveToken(env, "THREADS_ACCESS_TOKEN", payload.access_token, "threads_long_lived", expiresAtUtc);
          record("THREADS_ACCESS_TOKEN", true, "threads_long_lived", expiresAtUtc, null);
        } else {
          const message = graphError(payload, response.status);
          record("THREADS_ACCESS_TOKEN", false, stored?.record.kind ?? null, stored?.record.expiresAtUtc ?? null, message);
          if (isAuthExpiredError(message)) await notify(`threads-token-expired-${day}`, "Threads 재연결 필요",
            "Threads 토큰이 만료돼 자동 연장할 수 없습니다. Meta 개발자 > 앱 > Threads 사용 사례에서 토큰을 새로 만들어 GitHub Secrets THREADS_ACCESS_TOKEN에 넣어주세요. 이후엔 자동 연장됩니다.");
        }
      } catch (error) { record("THREADS_ACCESS_TOKEN", false, null, null, error instanceof Error ? error.message : String(error)); }
    } else if (stored) record("THREADS_ACCESS_TOKEN", true, stored.record.kind, stored.record.expiresAtUtc, null);
  }

  // Instagram: user token -> non-expiring page token for the configured IG account.
  for (const [name, userIdKey] of [["INSTAGRAM_ACCESS_TOKEN", "instagram_user_id"], ["INSTAGRAM2_ACCESS_TOKEN", "crosspost_ig_user_id"]] as const) {
    const source = sourceToken(env, name);
    if (!source || !due(name)) continue;
    const stored = await currentStored(env, name);
    if (stored?.record.kind === "ig_page") { record(name, true, "ig_page", null, null); continue; }
    const igRow = await env.DB.prepare("SELECT setting_value FROM system_settings WHERE setting_key=?").bind(userIdKey).first<{ setting_value: string }>();
    const igUserId = igRow?.setting_value?.trim();
    if (!igUserId) continue;
    try {
      const url = `${INSTAGRAM_GRAPH}/me/accounts?fields=access_token,instagram_business_account%7Bid%7D&limit=100&access_token=${encodeURIComponent(source)}`;
      const response = await fetcher(url, { headers: { accept: "application/json" } });
      const payload = await response.json().catch(() => null) as { data?: Array<{ access_token?: string; instagram_business_account?: { id?: string } }> } | null;
      const page = payload?.data?.find((item) => item.instagram_business_account?.id === igUserId);
      if (response.ok && page?.access_token) {
        await saveToken(env, name, page.access_token, "ig_page", null);
        record(name, true, "ig_page", null, null);
      } else {
        const message = response.ok ? `page_not_found for ${igUserId}` : graphError(payload, response.status);
        record(name, false, null, null, message);
        if (isAuthExpiredError(message)) await notify(`ig-token-expired-${name}-${day}`, "인스타 재연결 필요",
          "인스타 토큰이 만료됐습니다. Graph API 탐색기에서 토큰을 새로 받아 GitHub Secrets에 넣어주세요. 이후엔 만료 없는 페이지 토큰으로 자동 전환됩니다.");
      }
    } catch (error) { record(name, false, null, null, error instanceof Error ? error.message : String(error)); }
  }

  // Expiry warning (only Threads carries an expiry; page tokens do not expire).
  const threads = health.THREADS_ACCESS_TOKEN;
  if (threads?.expiresAtUtc && Date.parse(threads.expiresAtUtc) - now.getTime() < TOKEN_WARN_DAYS * 86400000)
    await notify(`threads-token-expiring-${day}`, "Threads 토큰 만료 임박", `만료 예정 ${threads.expiresAtUtc.slice(0, 10)} · 자동 연장이 실패하고 있어요. 재연결을 확인해주세요.`);

  await putSetting(env, "token_health", JSON.stringify(health));
  return Object.values(health).filter((item): item is TokenHealth => Boolean(item));
}

/** Test hook: drop the per-isolate overlay cache. */
export function __resetOverlay(): void { overlayCache = null; }
