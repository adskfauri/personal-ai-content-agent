import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AiProviderError,
  CloudflareAiProvider,
  SelfHostedAiProvider,
  openAiCompatibleEndpoint,
  runWithAiFallback,
  type AiProvider,
} from "../src/ai-provider";

afterEach(() => vi.unstubAllGlobals());

describe("AI providers", () => {
  it("adapts Workers AI to the common generate interface", async () => {
    const run = vi.fn(async () => ({ response: "정상" }));
    const provider = new CloudflareAiProvider({ run });
    await expect(provider.generate({ model: "test-model", prompt: "hello", maxTokens: 32 })).resolves.toBe("정상");
    expect(run).toHaveBeenCalledWith("test-model", expect.objectContaining({ max_tokens: 32 }));
  });

  it.each(["GEMMA_4_E2B", "QWEN3_4B"])("uses the selected Oracle model ID (%s) and bearer Worker Secret", async (model) => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer gateway-secret-test");
      expect(JSON.parse(String(init?.body))).toMatchObject({ model, stream: false, max_tokens: 100 });
      return Response.json({ choices: [{ message: { content: "한국어 응답" } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const provider = new SelfHostedAiProvider("https://ai.example.com/v1", "gateway-secret-test");
    await expect(provider.generate({ model, prompt: "질문", maxTokens: 100 })).resolves.toBe("한국어 응답");
    expect(fetchMock).toHaveBeenCalledWith("https://ai.example.com/v1/chat/completions", expect.objectContaining({
      method: "POST", signal: expect.any(AbortSignal),
    }));
  });

  it("supports an unauthenticated development endpoint only when no key is configured", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
      return Response.json({ choices: [{ message: { content: "OK" } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(new SelfHostedAiProvider("https://ai.example.com", undefined).testConnection("GEMMA_4_E2B")).resolves.toBeUndefined();
  });

  it("requires public HTTPS and rejects direct local Ollama endpoints", () => {
    expect(() => openAiCompatibleEndpoint("http://ai.example.com")).toThrow(/HTTPS/);
    expect(() => openAiCompatibleEndpoint("http://127.0.0.1:11434")).toThrow(/11434/);
    expect(() => openAiCompatibleEndpoint("https://169.254.169.254/v1")).toThrow(/public HTTPS/);
    expect(() => openAiCompatibleEndpoint("https://192.168.1.50/v1")).toThrow(/public HTTPS/);
    expect(() => openAiCompatibleEndpoint("https://ai.example.com:11434")).toThrow(/11434/);
    expect(openAiCompatibleEndpoint("https://8.8.8.8")).toBe("https://8.8.8.8/v1/chat/completions");
    expect(openAiCompatibleEndpoint("https://ai.example.com")).toBe("https://ai.example.com/v1/chat/completions");
    expect(openAiCompatibleEndpoint("https://ai.example.com/v1")).toBe("https://ai.example.com/v1/chat/completions");
  });

  it.each([400, 401, 403, 404, 429, 500, 502, 503, 504])("classifies HTTP %i without exposing the remote response", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("private upstream response", { status })));
    const error = await new SelfHostedAiProvider("https://ai.example.com", "key")
      .generate({ model: "QWEN3_4B", prompt: "hello", maxTokens: 8 }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(AiProviderError);
    if (!(error instanceof AiProviderError)) throw error;
    expect(error.status).toBe(status);
    expect(error.message).not.toContain("private upstream response");
    expect(error.retryable).toBe(status === 429 || status >= 500);
    if (status === 401 || status === 403) expect(error.failureKind).toBe("AUTH_FAILED");
  });

  it("classifies timeout and transport failures as retryable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("timeout", "TimeoutError"); }));
    await expect(new SelfHostedAiProvider("https://ai.example.com", "key", 5)
      .generate({ model: "GEMMA_4_E2B", prompt: "x", maxTokens: 8 }))
      .rejects.toMatchObject({ failureKind: "TIMEOUT", retryable: true });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("connection refused"); }));
    await expect(new SelfHostedAiProvider("https://ai.example.com", "key", 5)
      .generate({ model: "QWEN3_4B", prompt: "x", maxTokens: 8 }))
      .rejects.toMatchObject({ failureKind: "UNAVAILABLE", retryable: true });
  });

  it("rejects malformed JSON and empty completions without fallback eligibility", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not-json", { status: 200 })));
    await expect(new SelfHostedAiProvider("https://ai.example.com", "key")
      .generate({ model: "GEMMA_4_E2B", prompt: "x", maxTokens: 8 }))
      .rejects.toMatchObject({ failureKind: "INVALID_RESPONSE", retryable: false });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ choices: [{ message: { content: " " } }] })));
    await expect(new SelfHostedAiProvider("https://ai.example.com", "key")
      .generate({ model: "QWEN3_4B", prompt: "x", maxTokens: 8 }))
      .rejects.toMatchObject({ failureKind: "INVALID_RESPONSE", retryable: false });
  });
});

describe("bounded AI fallback", () => {
  const primary = { provider: "SELF_HOSTED" as const, model: "QWEN3_4B", endpoint: "https://ai.example.com" };
  const fallback = { provider: "CLOUDFLARE_WORKERS_AI" as const, model: "@cf/meta/llama-3.2-3b-instruct" };
  const action = (provider: AiProvider) => Promise.resolve(provider.id);

  it("uses Cloudflare once after a retryable Self-hosted error", async () => {
    const attempted: string[] = [];
    const result = await runWithAiFallback(primary, fallback, async (config, operation) => {
      attempted.push(config.provider);
      if (config.provider === "SELF_HOSTED") throw new AiProviderError("unavailable", "SELF_HOSTED", 503, true, "UNAVAILABLE");
      return operation({ id: config.provider, generate: vi.fn(), testConnection: vi.fn() } as unknown as AiProvider);
    }, action);
    expect(attempted).toEqual(["SELF_HOSTED", "CLOUDFLARE_WORKERS_AI"]);
    expect(result).toMatchObject({ value: "CLOUDFLARE_WORKERS_AI", provider: "CLOUDFLARE_WORKERS_AI", model: fallback.model, fallbackUsed: true });
  });

  it("does not fallback on authentication failures", async () => {
    const attempted: string[] = [];
    await expect(runWithAiFallback(primary, fallback, async (config) => {
      attempted.push(config.provider);
      throw new AiProviderError("unauthorized", "SELF_HOSTED", 401, false, "AUTH_FAILED");
    }, action)).rejects.toMatchObject({ status: 401 });
    expect(attempted).toEqual(["SELF_HOSTED"]);
  });
});
