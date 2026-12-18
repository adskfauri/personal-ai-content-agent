import { json, sha256 } from "./core";
import { staticKeyStatus } from "./api-tokens";

export interface AuthEnv {
  DB: D1Database;
  ADMIN_KEY?: string;
  PERSONAL_API_KEY?: string;
  COLLECTOR_KEY?: string;
  AUTH_MODE?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  ADMIN_GOOGLE_EMAIL?: string;
}

interface GoogleClaims {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  email?: string;
  email_verified?: boolean;
  nonce?: string;
}

const SESSION_COOKIE = "socialai_session";
const STATE_COOKIE = "socialai_oauth_state";
// 세션은 사용할 때마다 연장되는 30일 슬라이딩 방식이고, 최초 로그인 후 90일이 지나면 반드시 다시 로그인한다.
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const SESSION_HARD_CAP_SECONDS = 90 * 24 * 60 * 60;
const SESSION_EXTEND_AFTER_MS = 24 * 60 * 60 * 1000;

export async function authConfig(request: Request, env: AuthEnv): Promise<Response> {
  const session = await readSession(request, env);
  return json({
    authenticated: Boolean(session),
    email: session?.email ?? null,
    googleEnabled: googleEnabled(env),
    authMode: googleEnabled(env) ? "GOOGLE" : "LEGACY",
    localDevelopment: isLocal(request),
  });
}

export async function startGoogleLogin(request: Request, env: AuthEnv): Promise<Response> {
  if (!googleEnabled(env)) return json({ error: "google_auth_not_configured" }, 503);
  const origin = new URL(request.url).origin;
  const redirectUri = `${origin}/api/auth/callback`;
  const state = randomToken(32);
  const nonce = randomToken(24);
  const verifier = randomToken(48);
  const challenge = base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const now = new Date();
  await env.DB.prepare(`INSERT INTO oauth_states(state_hash,nonce,code_verifier,redirect_uri,created_at_utc,expires_at_utc)
    VALUES(?,?,?,?,?,?)`).bind(await sha256(state), nonce, verifier, redirectUri, now.toISOString(), new Date(now.getTime() + 10 * 60_000).toISOString()).run();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID as string,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return new Response(null, { status: 302, headers: {
    Location: url.toString(),
    "Set-Cookie": `${STATE_COOKIE}=${state}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
  } });
}

export async function finishGoogleLogin(request: Request, env: AuthEnv): Promise<Response> {
  if (!googleEnabled(env)) return json({ error: "google_auth_not_configured" }, 503);
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  if (!state || !code || cookie(request, STATE_COOKIE) !== state) return authFailure(url.origin, "로그인 응답이 올바르지 않습니다.");
  const stateHash = await sha256(state);
  const row = await env.DB.prepare(`DELETE FROM oauth_states WHERE state_hash=? RETURNING nonce,code_verifier,redirect_uri,expires_at_utc`)
    .bind(stateHash).first<{ nonce: string; code_verifier: string; redirect_uri: string; expires_at_utc: string }>();
  if (!row || Date.parse(row.expires_at_utc) <= Date.now()) return authFailure(url.origin, "로그인 요청이 만료되었습니다.");

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID as string,
      client_secret: env.GOOGLE_CLIENT_SECRET as string,
      redirect_uri: row.redirect_uri,
      grant_type: "authorization_code",
      code_verifier: row.code_verifier,
    }),
  });
  if (!tokenResponse.ok) return authFailure(url.origin, "Google 토큰 교환에 실패했습니다.");
  const token = await tokenResponse.json() as { id_token?: string };
  if (!token.id_token) return authFailure(url.origin, "Google ID 토큰이 없습니다.");
  const claims = await verifyGoogleIdToken(token.id_token, env.GOOGLE_CLIENT_ID as string);
  const allowed = env.ADMIN_GOOGLE_EMAIL?.trim().toLowerCase();
  if (!claims || claims.nonce !== row.nonce || !claims.email_verified || !allowed || claims.email?.toLowerCase() !== allowed) {
    return authFailure(url.origin, "허용되지 않은 Google 계정입니다.");
  }

  const sessionToken = randomToken(48);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_SECONDS * 1000);
  await env.DB.prepare(`INSERT INTO auth_sessions(token_hash,email,created_at_utc,expires_at_utc,last_seen_at_utc)
    VALUES(?,?,?,?,?)`).bind(await sha256(sessionToken), claims.email, now.toISOString(), expires.toISOString(), now.toISOString()).run();
  const response = new Response(null, { status: 302, headers: { Location: `${url.origin}/#home` } });
  response.headers.append("Set-Cookie", `${SESSION_COOKIE}=${sessionToken}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_HARD_CAP_SECONDS}`);
  response.headers.append("Set-Cookie", `${STATE_COOKIE}=; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return response;
}

export async function logout(request: Request, env: AuthEnv): Promise<Response> {
  const token = cookie(request, SESSION_COOKIE);
  if (token) await env.DB.prepare("UPDATE auth_sessions SET revoked_at_utc=? WHERE token_hash=?").bind(new Date().toISOString(), await sha256(token)).run();
  const response = json({ loggedOut: true });
  response.headers.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return response;
}

export async function authorizeRequest(request: Request, env: AuthEnv, collectorAllowed: boolean): Promise<boolean> {
  if (await readSession(request, env)) return true;
  const supplied = request.headers.get("X-SocialAI-Key") ?? "";
  if (!supplied) return false;
  const suppliedHash = await sha256(supplied);
  if (collectorAllowed && env.COLLECTOR_KEY && await sha256(env.COLLECTOR_KEY) === suppliedHash) return true;
  if (!legacyKeyAllowed(request, env)) return false;
  for (const value of [env.ADMIN_KEY, env.PERSONAL_API_KEY].filter((item): item is string => Boolean(item))) {
    if (await sha256(value) === suppliedHash) return legacyKeyPhaseAllows(request, env);
  }
  return false;
}

/** 신규 API 토큰 안정화 후 정적 키 폐기 일정: D+14 이후 읽기 전용, D+30 이후 차단. */
async function legacyKeyPhaseAllows(request: Request, env: AuthEnv): Promise<boolean> {
  const status = await staticKeyStatus(env);
  if (status.phase === "disabled") return false;
  return status.phase === "full" || request.method === "GET" || request.method === "HEAD";
}

export async function hasSession(request: Request, env: AuthEnv): Promise<boolean> { return Boolean(await readSession(request, env)); }

// The cross-platform command adapter gets its own key scope so a personal
// integration key can work with Google login enabled without opening every
// dashboard endpoint to API-key access.
export async function authorizeCommandRequest(request: Request, env: AuthEnv): Promise<boolean> {
  if (await readSession(request, env)) return true;
  const supplied = request.headers.get("X-SocialAI-Key") ?? "";
  if (!supplied || !env.PERSONAL_API_KEY) return false;
  if ((await sha256(supplied)) !== (await sha256(env.PERSONAL_API_KEY))) return false;
  return legacyKeyPhaseAllows(request, env);
}

function googleEnabled(env: AuthEnv): boolean {
  return env.AUTH_MODE?.toUpperCase() === "GOOGLE" && Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.ADMIN_GOOGLE_EMAIL);
}

function legacyKeyAllowed(request: Request, env: AuthEnv): boolean {
  return env.AUTH_MODE?.toUpperCase() !== "GOOGLE" || isLocal(request);
}

function isLocal(request: Request): boolean {
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1";
}

async function readSession(request: Request, env: AuthEnv): Promise<{ email: string } | null> {
  const token = cookie(request, SESSION_COOKIE);
  if (!token) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(`SELECT email,created_at_utc,expires_at_utc,revoked_at_utc,last_seen_at_utc FROM auth_sessions WHERE token_hash=?`)
    .bind(hash).first<{ email: string; created_at_utc: string; expires_at_utc: string; revoked_at_utc: string | null; last_seen_at_utc: string }>();
  const now = Date.now();
  if (!row || row.revoked_at_utc || Date.parse(row.expires_at_utc) <= now || Date.parse(row.created_at_utc) + SESSION_HARD_CAP_SECONDS * 1000 <= now) return null;
  if (now - Date.parse(row.last_seen_at_utc) > SESSION_EXTEND_AFTER_MS) { // D1 쓰기는 하루 한 번만
    const expires = new Date(Math.min(now + SESSION_SECONDS * 1000, Date.parse(row.created_at_utc) + SESSION_HARD_CAP_SECONDS * 1000)).toISOString();
    await env.DB.prepare("UPDATE auth_sessions SET last_seen_at_utc=?,expires_at_utc=? WHERE token_hash=?").bind(new Date(now).toISOString(), expires, hash).run();
  }
  return { email: row.email };
}

async function verifyGoogleIdToken(token: string, clientId: string): Promise<GoogleClaims | null> {
  try {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const header = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0]!))) as { alg?: string; kid?: string };
  const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[1]!))) as GoogleClaims;
  if (header.alg !== "RS256" || !header.kid) return null;
  const response = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!response.ok) return null;
  const keys = await response.json() as { keys?: Array<JsonWebKey & { kid?: string }> };
  const jwk = keys.keys?.find((key) => key.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const validSignature = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64Url(parts[2]!), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!validSignature || !["https://accounts.google.com", "accounts.google.com"].includes(claims.iss ?? "") || !audience.includes(clientId) || !claims.exp || claims.exp * 1000 <= Date.now()) return null;
  return claims;
  } catch { return null; }
}

function authFailure(origin: string, message: string): Response {
  return Response.redirect(`${origin}/?authError=${encodeURIComponent(message)}#home`, 302);
}

function cookie(request: Request, name: string): string | null {
  const value = request.headers.get("cookie") ?? "";
  for (const part of value.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) { try { return decodeURIComponent(rest.join("=")); } catch { return null; } }
  }
  return null;
}

function randomToken(bytes: number): string {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return base64Url(value);
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(normalized);
  const output = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) output[index] = binary.charCodeAt(index);
  return output;
}
