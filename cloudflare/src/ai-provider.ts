export type AiProviderId = "CLOUDFLARE_WORKERS_AI" | "SELF_HOSTED" | "GOOGLE_CLOUD_RUN";

export const GOOGLE_CLOUD_RUN_MODELS = {
  gemma: "gemma-4-e2b",
  qwen: "qwen3-4b",
} as const;

export type GoogleCloudRunModel = typeof GOOGLE_CLOUD_RUN_MODELS[keyof typeof GOOGLE_CLOUD_RUN_MODELS];

export function isGoogleCloudRunModel(value: unknown): value is GoogleCloudRunModel {
  return value === GOOGLE_CLOUD_RUN_MODELS.gemma || value === GOOGLE_CLOUD_RUN_MODELS.qwen;
}

export interface AiRequest {
  model: string;
  prompt: string;
  maxTokens: number;
  temperature?: number;
}

export interface AiProvider {
  readonly id: AiProviderId;
  generate(request: AiRequest): Promise<string>;
  testConnection(model: string): Promise<void>;
}

export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly provider: AiProviderId,
    readonly status: number | null,
    readonly retryable: boolean,
    readonly code?: string,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

export class CloudflareAiProvider implements AiProvider {
  readonly id = "CLOUDFLARE_WORKERS_AI" as const;
  constructor(private readonly binding: AiBinding) {}

  async generate(request: AiRequest): Promise<string> {
    try {
      const result = await this.binding.run(request.model, {
        messages: [{ role: "user", content: request.prompt }],
        max_tokens: request.maxTokens,
        temperature: request.temperature ?? 0.45,
      });
      const text = readCloudflareText(result);
      if (!text) throw new AiProviderError("Workers AI returned no text", this.id, null, false);
      return text;
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError("Workers AI request failed", this.id, null, true);
    }
  }

  async testConnection(model: string): Promise<void> {
    await this.generate({ model, prompt: "Reply with only: OK", maxTokens: 8, temperature: 0 });
  }
}

export class SelfHostedAiProvider implements AiProvider {
  readonly id = "SELF_HOSTED" as const;
  private readonly completionUrl: string;

  constructor(endpoint: string, private readonly apiKey?: string, private readonly timeoutMs = 20_000) {
    this.completionUrl = openAiCompatibleEndpoint(endpoint);
  }

  async generate(request: AiRequest): Promise<string> {
    const headers = new Headers({ "content-type": "application/json" });
    if (this.apiKey) headers.set("authorization", `Bearer ${this.apiKey}`);
    let response: Response;
    try {
      response = await fetch(this.completionUrl, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify({
          model: request.model,
          messages: [{ role: "user", content: request.prompt }],
          max_tokens: request.maxTokens,
          temperature: request.temperature ?? 0.45,
          stream: false,
        }),
      });
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      throw new AiProviderError(timedOut ? "Self-hosted AI request timed out" : "Self-hosted AI connection failed", this.id, null, true);
    }
    if (!response.ok) {
      // Do not retain a server response body: it may contain private endpoint or model details.
      throw new AiProviderError(`Self-hosted AI returned HTTP ${response.status}`, this.id, response.status,
        isRetryableAiStatus(response.status));
    }
    try {
      const body = await response.json() as OpenAiResponse;
      const content = body.choices?.[0]?.message?.content;
      const text = typeof content === "string" ? content
        : Array.isArray(content) ? content.map((part) => typeof part === "string" ? part : part.text ?? "").join("")
          : "";
      if (!text.trim()) throw new AiProviderError("Self-hosted AI returned no text", this.id, response.status, false);
      return text;
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError("Self-hosted AI returned invalid JSON", this.id, response.status, false);
    }
  }

  async testConnection(model: string): Promise<void> {
    await this.generate({ model, prompt: "Reply with only: OK", maxTokens: 8, temperature: 0 });
  }
}

interface GoogleServiceAccountCredentials {
  type: "service_account";
  client_email: string;
  private_key: string;
  private_key_id?: string;
}

interface GoogleIdTokenResponse { id_token?: string; expires_in?: number; }
interface CachedGoogleIdToken { token: string; expiresAt: number; }

const googleIdTokenCache = new Map<string, CachedGoogleIdToken>();
const googleIdTokenPending = new Map<string, Promise<string>>();

/** Calls a private Cloud Run service using a short-lived Google ID token.
 * The service-account JSON is supplied by a Worker Secret, never D1 or browser data.
 */
export class GoogleCloudRunAiProvider implements AiProvider {
  readonly id = "GOOGLE_CLOUD_RUN" as const;
  private readonly endpoint: string;
  private readonly completionUrl: string;
  private readonly audience: string;
  private readonly credentials: GoogleServiceAccountCredentials;

  constructor(endpoint: string, credentialsJson: string | undefined, private readonly timeoutMs = 210_000,
    private readonly fetcher: typeof fetch = fetch) {
    const parsedEndpoint = normalizeGoogleCloudRunEndpoint(endpoint);
    if (!credentialsJson) throw new AiProviderError("Google Cloud Run service-account Secret is not configured", this.id, null, false);
    try {
      const parsed = JSON.parse(credentialsJson) as Partial<GoogleServiceAccountCredentials>;
      if (parsed.type !== "service_account" || typeof parsed.client_email !== "string"
          || typeof parsed.private_key !== "string" || !parsed.private_key.includes("BEGIN PRIVATE KEY")) {
        throw new Error("Invalid service account credentials");
      }
      this.credentials = parsed as GoogleServiceAccountCredentials;
    } catch {
      throw new AiProviderError("Google Cloud Run service-account Secret is invalid", this.id, null, false);
    }
    this.endpoint = parsedEndpoint;
    this.audience = parsedEndpoint;
    this.completionUrl = openAiCompatibleEndpoint(parsedEndpoint);
  }

  async generate(request: AiRequest): Promise<string> {
    const token = await this.idToken();
    let response: Response;
    try {
      response = await this.fetcher(this.completionUrl, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify({
          model: request.model,
          messages: [{ role: "user", content: request.prompt }],
          max_tokens: request.maxTokens,
          temperature: request.temperature ?? 0.45,
          stream: false,
        }),
      });
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      throw new AiProviderError(timedOut ? "Google Cloud Run AI request timed out" : "Google Cloud Run connection failed",
        this.id, null, true);
    }
    if (!response.ok) {
      throw new AiProviderError(`Google Cloud Run AI returned HTTP ${response.status}`, this.id, response.status,
        isRetryableAiStatus(response.status));
    }
    try {
      const body = await response.json() as OpenAiResponse;
      const content = body.choices?.[0]?.message?.content;
      const text = typeof content === "string" ? content
        : Array.isArray(content) ? content.map((part) => typeof part === "string" ? part : part.text ?? "").join("")
          : "";
      if (!text.trim()) throw new AiProviderError("Google Cloud Run AI returned no text", this.id, response.status, false);
      return text;
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError("Google Cloud Run AI returned invalid JSON", this.id, response.status, false);
    }
  }

  async testConnection(model: string): Promise<void> {
    await this.generate({ model, prompt: "Reply with only: OK", maxTokens: 8, temperature: 0 });
  }

  private async idToken(): Promise<string> {
    const key = `${this.credentials.client_email}:${this.audience}`;
    const cached = googleIdTokenCache.get(key);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const pending = googleIdTokenPending.get(key);
    if (pending) return pending;
    const request = this.fetchIdToken().then(({ token, expiresAt }) => {
      googleIdTokenCache.set(key, { token, expiresAt });
      return token;
    }).finally(() => googleIdTokenPending.delete(key));
    googleIdTokenPending.set(key, request);
    return request;
  }

  private async fetchIdToken(): Promise<CachedGoogleIdToken> {
    let assertion: string;
    try {
      const now = Math.floor(Date.now() / 1000);
      const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT", ...(this.credentials.private_key_id ? { kid: this.credentials.private_key_id } : {}) }));
      const payload = base64Url(JSON.stringify({
        iss: this.credentials.client_email,
        sub: this.credentials.client_email,
        aud: "https://oauth2.googleapis.com/token",
        target_audience: this.audience,
        iat: now,
        exp: now + 3600,
      }));
      const content = `${header}.${payload}`;
      const key = await crypto.subtle.importKey("pkcs8", pemToArrayBuffer(this.credentials.private_key),
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
      const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(content));
      assertion = `${content}.${base64Url(new Uint8Array(signature))}`;
    } catch {
      throw new AiProviderError("Google service-account signing key is invalid", this.id, null, false);
    }

    let response: Response;
    try {
      response = await this.fetcher("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        signal: AbortSignal.timeout(Math.min(this.timeoutMs, 15_000)),
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }),
      });
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      throw new AiProviderError(timedOut ? "Google ID token request timed out" : "Google ID token request failed",
        this.id, null, true);
    }
    if (!response.ok) throw new AiProviderError(`Google ID token request returned HTTP ${response.status}`, this.id,
      response.status, isRetryableAiStatus(response.status));

    let tokenResponse: GoogleIdTokenResponse;
    try { tokenResponse = await response.json() as GoogleIdTokenResponse; }
    catch { throw new AiProviderError("Google ID token response was invalid", this.id, response.status, false); }
    const expiresIn = Number(tokenResponse.expires_in);
    if (!tokenResponse.id_token || !Number.isFinite(expiresIn) || expiresIn <= 60) {
      throw new AiProviderError("Google did not return a usable ID token", this.id, response.status, false);
    }
    return { token: tokenResponse.id_token, expiresAt: Date.now() + (expiresIn - 60) * 1000 };
  }
}

export interface AiProviderConfig { provider: AiProviderId; model: string; endpoint?: string; }
export interface AiFallbackConfig { provider: AiProviderId; model: string; endpoint?: string; }
export type AiExecution = <T>(config: AiProviderConfig, action: (provider: AiProvider) => Promise<T>) => Promise<T>;

export async function runWithAiFallback<T>(
  primary: AiProviderConfig,
  fallback: AiFallbackConfig | null,
  execute: AiExecution,
  action: (provider: AiProvider) => Promise<T>,
  shouldFallback: (error: unknown) => boolean = (error) => error instanceof AiProviderError && error.retryable,
): Promise<{ value: T; provider: AiProviderId; model: string; fallbackUsed: boolean }> {
  try {
    return { value: await execute(primary, action), provider: primary.provider, model: primary.model, fallbackUsed: false };
  } catch (error) {
    const retryable = shouldFallback(error);
    if (!retryable || !fallback || fallback.provider === primary.provider) throw error;
    const value = await execute(fallback, action);
    return { value, provider: fallback.provider, model: fallback.model, fallbackUsed: true };
  }
}

export function openAiCompatibleEndpoint(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error("AI endpoint must be a valid HTTPS URL"); }
  const host = url.hostname.toLowerCase();
  const isIpv4Literal = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash
      || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")
      || isIpv4Literal || host.includes(":") || url.port === "11434") {
    throw new Error("AI endpoint must be a public HTTPS URL; do not expose Ollama port 11434 directly");
  }
  const path = url.pathname.replace(/\/+$/, "");
  const completionPath = path.endsWith("/v1/chat/completions") ? path : path.endsWith("/v1") ? `${path}/chat/completions` : `${path}/v1/chat/completions`;
  return `${url.origin}${completionPath}`;
}

export function normalizeGoogleCloudRunEndpoint(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error("Google Cloud Run endpoint must be a valid HTTPS URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.port
      || !url.hostname.toLowerCase().endsWith(".run.app") || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error("Google Cloud Run endpoint must be the HTTPS root URL of a *.run.app service");
  }
  return url.origin;
}

export function isRetryableAiStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function pemToArrayBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s+/g, "");
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return bytes.buffer;
}

function base64Url(value: string | Uint8Array): string {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

interface OpenAiResponse {
  choices?: Array<{ message?: { content?: string | Array<string | { text?: string }> } }>;
}

function readCloudflareText(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const result = value as { response?: unknown; result?: { response?: unknown } };
  if (typeof result.response === "string") return result.response;
  return typeof result.result?.response === "string" ? result.result.response : null;
}
