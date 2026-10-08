export type AiProviderId = "CLOUDFLARE_WORKERS_AI" | "SELF_HOSTED";
export type AiProviderFailureKind = "UNAVAILABLE" | "AUTH_FAILED" | "TIMEOUT" | "HTTP_ERROR" | "INVALID_RESPONSE";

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
    readonly failureKind?: AiProviderFailureKind,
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
      if (!text) throw new AiProviderError("Workers AI returned no text", this.id, null, false, "INVALID_RESPONSE");
      return text;
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError("Workers AI request failed", this.id, null, true, "UNAVAILABLE");
    }
  }

  async testConnection(model: string): Promise<void> {
    await this.generate({ model, prompt: "Reply with only: OK", maxTokens: 8, temperature: 0 });
  }
}

/** Calls the authenticated OpenAI-compatible gateway hosted beside the self-hosted model runtime. */
export class SelfHostedAiProvider implements AiProvider {
  readonly id = "SELF_HOSTED" as const;
  private readonly completionUrl: string;

  constructor(endpoint: string, private readonly apiKey?: string, private readonly timeoutMs = 180_000) {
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
      throw new AiProviderError(timedOut ? "Self-hosted AI request timed out" : "Self-hosted AI connection failed", this.id, null, true,
        timedOut ? "TIMEOUT" : "UNAVAILABLE");
    }
    if (!response.ok) {
      const authFailed = response.status === 401 || response.status === 403;
      const retryable = response.status === 429 || response.status >= 500;
      throw new AiProviderError(`Self-hosted AI returned HTTP ${response.status}`, this.id, response.status, retryable,
        authFailed ? "AUTH_FAILED" : retryable ? "UNAVAILABLE" : "HTTP_ERROR");
    }
    try {
      const body = await response.json() as OpenAiResponse;
      const content = body.choices?.[0]?.message?.content;
      const text = typeof content === "string" ? content
        : Array.isArray(content) ? content.map((part) => typeof part === "string" ? part : part.text ?? "").join("")
          : "";
      if (!text.trim()) throw new AiProviderError("Self-hosted AI returned no text", this.id, response.status, false, "INVALID_RESPONSE");
      return text;
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError("Self-hosted AI returned invalid JSON", this.id, response.status, false, "INVALID_RESPONSE");
    }
  }

  async testConnection(model: string): Promise<void> {
    await this.generate({ model, prompt: "Reply with only: OK", maxTokens: 8, temperature: 0 });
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
): Promise<{ value: T; provider: AiProviderId; model: string; fallbackUsed: boolean }> {
  try {
    return { value: await execute(primary, action), provider: primary.provider, model: primary.model, fallbackUsed: false };
  } catch (error) {
    const retryable = error instanceof AiProviderError && error.retryable;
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
  const validPublicIpv4 = !isIpv4Literal || isPublicIpv4(host);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash
      || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")
      || !validPublicIpv4 || host.includes(":") || url.port === "11434") {
    throw new Error("AI endpoint must be public HTTPS with a public hostname or IPv4; do not expose Ollama port 11434 directly");
  }
  const path = url.pathname.replace(/\/+$/, "");
  const completionPath = path.endsWith("/v1/chat/completions") ? path : path.endsWith("/v1") ? `${path}/chat/completions` : `${path}/v1/chat/completions`;
  return `${url.origin}${completionPath}`;
}

function isPublicIpv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const a = parts[0]!; const b = parts[1]!; const c = parts[2]!;
  return a !== 0 && a !== 10 && a !== 127 && a < 224
    && !(a === 100 && b >= 64 && b <= 127)
    && !(a === 169 && b === 254)
    && !(a === 172 && b >= 16 && b <= 31)
    && !(a === 192 && b === 168)
    && !(a === 192 && b === 0 && c === 0)
    && !(a === 192 && b === 0 && c === 2)
    && !(a === 192 && b === 88 && c === 99)
    && !(a === 198 && (b === 18 || b === 19))
    && !(a === 198 && b === 51 && c === 100)
    && !(a === 203 && b === 0 && c === 113);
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
