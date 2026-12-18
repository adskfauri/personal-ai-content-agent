// 개인 API 토큰: 용도(범위)별 발급, SHA-256 해시만 저장, 감사 로그·속도 제한·Idempotency-Key.
import { json, sha256 } from "./core";

export const TOKEN_SCOPES = ["schedule:read", "schedule:write", "publish:retry"] as const;
export type TokenScope = typeof TOKEN_SCOPES[number];
export const DEFAULT_SCOPES: TokenScope[] = ["schedule:read"];
export const TOKEN_DEFAULT_DAYS = 90;
export const TOKEN_MAX_DAYS = 365;
export const ROTATE_GRACE_HOURS = 24;
export const RATE_LIMIT_PER_MINUTE = 60;
export const STATIC_KEY_DEMOTE_DAYS = 14;
export const STATIC_KEY_SUNSET_DAYS = 30;

export interface TokenEnv { DB: D1Database }
export interface TokenAuth { id: string; name: string; prefix: string; scopes: TokenScope[] }

const READ_PREFIXES = ["/api/schedule", "/api/candidates", "/api/flower/posts", "/api/dashboard", "/api/summary", "/api/publish-history", "/api/sources", "/api/planning"];

/** 요청이 요구하는 범위. null이면 토큰으로는 불가능(세션 전용: 즉시 게시, 설정 변경, 토큰 관리 등). */
export function requiredScope(method: string, pathname: string): TokenScope | null {
  if (method === "GET" || method === "HEAD") return READ_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix + "/")) ? "schedule:read" : null;
  if (method === "POST" && pathname === "/api/schedule/reorder") return "schedule:write";
  if (method === "POST" && pathname === "/api/flower/posts/reorder") return "schedule:write";
  if (method === "PUT" && /^\/api\/flower\/posts\/[0-9a-f-]{36}$/.test(pathname)) return "schedule:write";
  if (method === "POST" && /^\/api\/candidates\/[^/]+\/(schedule|cancel-schedule)$/.test(pathname)) return "schedule:write";
  if (method === "POST" && /^\/api\/candidates\/[^/]+\/retry$/.test(pathname)) return "publish:retry";
  return null;
}

/** /api/commands 인텐트별 범위. PUBLISH_NOW는 세션 전용. */
export function commandScope(intent: string | undefined): TokenScope | null {
  if (!intent) return null;
  if (intent === "PUBLISH_NOW") return null;
  return intent.startsWith("GET_") ? "schedule:read" : "schedule:write";
}

export function parseScopes(raw: unknown): TokenScope[] | null {
  if (!Array.isArray(raw)) return null;
  const scopes = [...new Set(raw.map(String))];
  if (!scopes.length || scopes.some((scope) => !(TOKEN_SCOPES as readonly string[]).includes(scope))) return null;
  return scopes as TokenScope[];
}

function randomToken(): string {
  const bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
  let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
  return "sai_" + btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function issueToken(env: TokenEnv, name: string, scopes: TokenScope[], days: number, rotatedFrom: string | null = null): Promise<{ id: string; token: string; expiresAtUtc: string }> {
  const token = randomToken(); const id = crypto.randomUUID(); const now = new Date();
  const expires = new Date(now.getTime() + Math.min(TOKEN_MAX_DAYS, Math.max(1, days)) * 86400000).toISOString();
  await env.DB.prepare(`INSERT INTO api_tokens(id,name,token_hash,token_prefix,scopes,created_at_utc,expires_at_utc,rotated_from) VALUES(?,?,?,?,?,?,?,?)`)
    .bind(id, name.slice(0, 60), await sha256(token), token.slice(0, 8), scopes.join(","), now.toISOString(), expires, rotatedFrom).run();
  await ensureStaticKeySchedule(env, now);
  return { id, token, expiresAtUtc: expires };
}

export async function authenticateBearer(request: Request, env: TokenEnv): Promise<TokenAuth | null> {
  const match = (request.headers.get("authorization") ?? "").match(/^Bearer\s+(sai_[A-Za-z0-9_-]{20,80})$/i);
  if (!match) return null;
  const row = await env.DB.prepare(`SELECT id,name,token_prefix,scopes,expires_at_utc,revoked_at_utc,revoke_after_utc,last_used_at_utc FROM api_tokens WHERE token_hash=?`)
    .bind(await sha256(match[1]!)).first<{ id: string; name: string; token_prefix: string; scopes: string; expires_at_utc: string; revoked_at_utc: string | null; revoke_after_utc: string | null; last_used_at_utc: string | null }>();
  const now = Date.now();
  if (!row || row.revoked_at_utc || Date.parse(row.expires_at_utc) <= now || (row.revoke_after_utc && Date.parse(row.revoke_after_utc) <= now)) return null;
  if (!row.last_used_at_utc || now - Date.parse(row.last_used_at_utc) > 60_000) {
    await env.DB.prepare("UPDATE api_tokens SET last_used_at_utc=? WHERE id=?").bind(new Date(now).toISOString(), row.id).run();
  }
  return { id: row.id, name: row.name, prefix: row.token_prefix, scopes: row.scopes.split(",").filter(Boolean) as TokenScope[] };
}

export async function recordAudit(env: TokenEnv, request: Request, actor: string, tokenId: string | null, status: number): Promise<void> {
  try {
    const ip = request.headers.get("cf-connecting-ip") ?? "";
    await env.DB.prepare("INSERT INTO audit_log(created_at_utc,actor,token_id,method,path,status,ip_hash) VALUES(?,?,?,?,?,?,?)")
      .bind(new Date().toISOString(), actor, tokenId, request.method, new URL(request.url).pathname.slice(0, 120), status, ip ? (await sha256(ip)).slice(0, 16) : null).run();
  } catch { /* 감사 기록 실패가 요청을 막지 않는다 */ }
}

export async function rateLimited(env: TokenEnv, tokenId: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT COUNT(*) n FROM audit_log WHERE token_id=? AND created_at_utc>?").bind(tokenId, new Date(Date.now() - 60_000).toISOString()).first<{ n: number }>();
  return Number(row?.n ?? 0) >= RATE_LIMIT_PER_MINUTE;
}

/** 같은 Idempotency-Key로 같은 요청이면 저장된 응답을 재생하고, 내용이 다르면 422. */
export async function idempotencyReplay(env: TokenEnv, tokenId: string, key: string, signature: string): Promise<Response | null> {
  const hash = await sha256(`${tokenId}:${key}`);
  const row = await env.DB.prepare("SELECT request_sig,response_status,response_body,created_at_utc FROM idempotency_keys WHERE key_hash=?").bind(hash)
    .first<{ request_sig: string; response_status: number; response_body: string; created_at_utc: string }>();
  if (!row || Date.now() - Date.parse(row.created_at_utc) > 24 * 3600_000) return null;
  if (row.request_sig !== signature) return json({ error: "idempotency_key_reused_with_different_request" }, 422);
  return new Response(row.response_body, { status: row.response_status, headers: { "content-type": "application/json; charset=utf-8", "Idempotent-Replay": "true" } });
}
export async function idempotencyStore(env: TokenEnv, tokenId: string, key: string, signature: string, response: Response): Promise<void> {
  if (response.status >= 500) return;
  const body = await response.clone().text();
  await env.DB.prepare("INSERT OR REPLACE INTO idempotency_keys(key_hash,token_id,request_sig,response_status,response_body,created_at_utc) VALUES(?,?,?,?,?,?)")
    .bind(await sha256(`${tokenId}:${key}`), tokenId, signature, response.status, body.slice(0, 20000), new Date().toISOString()).run();
  await env.DB.prepare("DELETE FROM idempotency_keys WHERE created_at_utc<?").bind(new Date(Date.now() - 24 * 3600_000).toISOString()).run();
}

async function setting(env: TokenEnv, key: string): Promise<string | null> {
  return (await env.DB.prepare("SELECT setting_value v FROM system_settings WHERE setting_key=?").bind(key).first<{ v: string }>())?.v ?? null;
}
/** 첫 토큰 발급 시점부터 기존 정적 키 폐기 일정(D+14 읽기 전용, D+30 차단)을 고정한다. */
export async function ensureStaticKeySchedule(env: TokenEnv, now = new Date()): Promise<void> {
  if (await setting(env, "static_key_demote_at")) return;
  const at = (days: number) => new Date(now.getTime() + days * 86400000).toISOString();
  for (const [key, value] of [["static_key_demote_at", at(STATIC_KEY_DEMOTE_DAYS)], ["static_key_sunset_at", at(STATIC_KEY_SUNSET_DAYS)]] as const) {
    await env.DB.prepare("INSERT OR IGNORE INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES(?,?,?)").bind(key, value, now.toISOString()).run();
  }
}
export type StaticKeyPhase = "full" | "read_only" | "disabled";
export async function staticKeyStatus(env: TokenEnv, now = Date.now()): Promise<{ phase: StaticKeyPhase; demoteAtUtc: string | null; sunsetAtUtc: string | null }> {
  const demote = await setting(env, "static_key_demote_at"); const sunset = await setting(env, "static_key_sunset_at");
  const phase: StaticKeyPhase = sunset && Date.parse(sunset) <= now ? "disabled" : demote && Date.parse(demote) <= now ? "read_only" : "full";
  return { phase, demoteAtUtc: demote, sunsetAtUtc: sunset };
}

export async function listTokens(env: TokenEnv): Promise<unknown> {
  const rows = await env.DB.prepare(`SELECT id,name,token_prefix prefix,scopes,created_at_utc createdAtUtc,expires_at_utc expiresAtUtc,last_used_at_utc lastUsedAtUtc,
    revoked_at_utc revokedAtUtc,revoke_after_utc revokeAfterUtc FROM api_tokens ORDER BY created_at_utc DESC LIMIT 50`).all<{ scopes: string }>();
  const audit = await env.DB.prepare("SELECT created_at_utc t,actor,method,path,status FROM audit_log ORDER BY id DESC LIMIT 100").all();
  return { tokens: rows.results.map((row) => ({ ...row, scopes: row.scopes.split(",") })), audit: audit.results, staticKey: await staticKeyStatus(env),
    scopes: TOKEN_SCOPES, defaultScopes: DEFAULT_SCOPES, defaultDays: TOKEN_DEFAULT_DAYS };
}

/** 토큰 관리 API. 세션 로그인 전용이며, 원문 토큰은 발급 응답에서 한 번만 돌려준다. */
export async function handleTokenManagement(request: Request, env: TokenEnv, url: URL): Promise<Response | null> {
  if (url.pathname === "/api/tokens" && request.method === "GET") return json(await listTokens(env));
  if (url.pathname === "/api/tokens" && request.method === "POST") {
    const body = await request.json().catch(() => null) as { name?: unknown; scopes?: unknown; days?: unknown } | null;
    const scopes = parseScopes(body?.scopes); const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name || !scopes) return json({ error: "name_and_scopes_required", scopes: TOKEN_SCOPES }, 400);
    const days = Number.isFinite(Number(body?.days)) ? Number(body?.days) : TOKEN_DEFAULT_DAYS;
    return json(await issueToken(env, name, scopes, days), 201);
  }
  const action = url.pathname.match(/^\/api\/tokens\/([0-9a-f-]{36})\/(revoke|rotate)$/);
  if (action && request.method === "POST") {
    const row = await env.DB.prepare("SELECT name,scopes,expires_at_utc,created_at_utc,revoked_at_utc FROM api_tokens WHERE id=?").bind(action[1]).first<{ name: string; scopes: string; expires_at_utc: string; created_at_utc: string; revoked_at_utc: string | null }>();
    if (!row || row.revoked_at_utc) return json({ error: "not_found" }, 404);
    const now = new Date();
    if (action[2] === "revoke") { await env.DB.prepare("UPDATE api_tokens SET revoked_at_utc=? WHERE id=?").bind(now.toISOString(), action[1]).run(); return json({ revoked: true }); }
    const days = Math.max(1, Math.round((Date.parse(row.expires_at_utc) - Date.parse(row.created_at_utc)) / 86400000));
    const created = await issueToken(env, row.name, row.scopes.split(",") as TokenScope[], days, action[1]!);
    await env.DB.prepare("UPDATE api_tokens SET revoke_after_utc=? WHERE id=?").bind(new Date(now.getTime() + ROTATE_GRACE_HOURS * 3600_000).toISOString(), action[1]).run();
    return json({ ...created, oldTokenValidUntilUtc: new Date(now.getTime() + ROTATE_GRACE_HOURS * 3600_000).toISOString() }, 201);
  }
  return null;
}
