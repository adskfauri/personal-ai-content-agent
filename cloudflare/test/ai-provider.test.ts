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

  it("accepts Workers AI responses that arrive as already-parsed JSON", async () => {
    const provider = new CloudflareAiProvider({ run: vi.fn(async () => ({ response: { posts: [{ title: "a" }] } })) });
    await expect(provider.generate({ model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", prompt: "json", maxTokens: 32 }))
      .resolves.toBe('{"posts":[{"title":"a"}]}');
  });

  it("uses an HTTPS OpenAI-compatible endpoint with the Worker Secret as bearer auth", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer secret-test");
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: "qwen2.5:7b", stream: false });
      return Response.json({ choices: [{ message: { content: "응답" } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const provider = new SelfHostedAiProvider("https://ai.example.com/v1", "secret-test");
    await expect(provider.generate({ model: "qwen2.5:7b", prompt: "질문", maxTokens: 100 })).resolves.toBe("응답");
    expect(fetchMock).toHaveBeenCalledWith("https://ai.example.com/v1/chat/completions", expect.any(Object));
  });

  it("requires a public HTTPS endpoint and does not allow direct local Ollama URLs", () => {
    expect(() => openAiCompatibleEndpoint("http://ai.example.com")).toThrow(/HTTPS/);
    expect(() => openAiCompatibleEndpoint("http://127.0.0.1:11434")).toThrow(/11434/);
    expect(() => openAiCompatibleEndpoint("https://169.254.169.254/v1")).toThrow(/public HTTPS/);
    expect(() => openAiCompatibleEndpoint("https://ai.example.com:11434")).toThrow(/11434/);
    expect(openAiCompatibleEndpoint("https://ai.example.com")).toBe("https://ai.example.com/v1/chat/completions");
    expect(openAiCompatibleEndpoint("https://ai.example.com/v1")).toBe("https://ai.example.com/v1/chat/completions");
  });

});

describe("bounded AI fallback", () => {
  const primary = { provider: "SELF_HOSTED" as const, model: "qwen2.5:7b", endpoint: "https://ai.example.com" };
  const fallback = { provider: "CLOUDFLARE_WORKERS_AI" as const, model: "@cf/meta/llama-3.2-3b-instruct" };
  const action = (provider: AiProvider) => Promise.resolve(provider.id);

  it("uses Cloudflare once after a retryable Self-hosted 5xx", async () => {
    const attempted: string[] = [];
    const result = await runWithAiFallback(primary, fallback, async (config, operation) => {
      attempted.push(config.provider);
      if (config.provider === "SELF_HOSTED") throw new AiProviderError("unavailable", "SELF_HOSTED", 503, true);
      return operation({ id: config.provider, generate: vi.fn(), testConnection: vi.fn() } as unknown as AiProvider);
    }, action);
    expect(attempted).toEqual(["SELF_HOSTED", "CLOUDFLARE_WORKERS_AI"]);
    expect(result).toMatchObject({ value: "CLOUDFLARE_WORKERS_AI", provider: "CLOUDFLARE_WORKERS_AI", model: fallback.model, fallbackUsed: true });
  });

  it("does not fallback on an authentication 401", async () => {
    const attempted: string[] = [];
    await expect(runWithAiFallback(primary, fallback, async (config) => {
      attempted.push(config.provider);
      throw new AiProviderError("unauthorized", "SELF_HOSTED", 401, false);
    }, action)).rejects.toMatchObject({ status: 401 });
    expect(attempted).toEqual(["SELF_HOSTED"]);
  });
});
