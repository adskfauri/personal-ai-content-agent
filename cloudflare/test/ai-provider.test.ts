import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AiProviderError,
  CloudflareAiProvider,
  GoogleCloudRunAiProvider,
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

  it("uses a short-lived Google ID token for a private Cloud Run service", async () => {
    const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    const keyDer = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const keyBase64 = btoa(String.fromCharCode(...keyDer));
    const privateKey = `-----BEGIN PRIVATE KEY-----\n${keyBase64}\n-----END PRIVATE KEY-----`;
    const tokenPayload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).replace(/=+$/g, "");
    const idToken = `header.${tokenPayload}.signature`;
    const requests: Array<{ url: string; authorization?: string; body?: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, authorization: new Headers(init?.headers).get("authorization") ?? undefined, body: String(init?.body ?? "") });
      if (url === "https://oauth2.googleapis.com/token") {
        const form = new URLSearchParams(String(init?.body));
        expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
        const assertion = form.get("assertion")!;
        const payload = JSON.parse(atob(assertion.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
        expect(payload).toMatchObject({ iss: "socialai-invoker@example.iam.gserviceaccount.com", target_audience: "https://gemma-123-uc.a.run.app" });
        return Response.json({ id_token: idToken, expires_in: 3600 });
      }
      return Response.json({ choices: [{ message: { content: "한국어 응답" } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const credentials = JSON.stringify({ type: "service_account", client_email: "socialai-invoker@example.iam.gserviceaccount.com", private_key: privateKey });
    const provider = new GoogleCloudRunAiProvider("https://gemma-123-uc.a.run.app", credentials, 15_000);

    await expect(provider.generate({ model: "gemma-4-e2b", prompt: "테스트", maxTokens: 32 })).resolves.toBe("한국어 응답");
    expect(requests).toHaveLength(2);
    expect(requests[1]?.url).toBe("https://gemma-123-uc.a.run.app/v1/chat/completions");
    expect(requests[1]?.authorization).toBe(`Bearer ${idToken}`);
    expect(JSON.parse(requests[1]?.body ?? "")).toMatchObject({ model: "gemma-4-e2b", stream: false });
  });

  it("rejects non-Cloud-Run endpoints and malformed service-account secrets", () => {
    expect(() => new GoogleCloudRunAiProvider("https://attacker.example/v1", "{}" )).toThrow(/run.app/);
    expect(() => new GoogleCloudRunAiProvider("https://model-123.a.run.app", "{}" )).toThrow(/Secret is invalid/);
  });

  it("does not treat a malformed service-account signing key as a retryable network failure", async () => {
    const fetchMock = vi.fn();
    const credentials = JSON.stringify({ type: "service_account", client_email: "socialai-test@example.iam.gserviceaccount.com",
      private_key: "-----BEGIN PRIVATE KEY-----\\nnot-a-real-key\\n-----END PRIVATE KEY-----" });
    const provider = new GoogleCloudRunAiProvider("https://model-123.a.run.app", credentials, 15_000, fetchMock);

    await expect(provider.generate({ model: "gemma-4-e2b", prompt: "test", maxTokens: 8 }))
      .rejects.toMatchObject({ retryable: false, status: null });
    expect(fetchMock).not.toHaveBeenCalled();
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
