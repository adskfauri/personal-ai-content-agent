import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";

describe("public legal pages", () => {
  it.each([
    ["/privacy", "/privacy-policy.html"],
    ["/privacy/", "/privacy-policy.html"],
    ["/data-deletion", "/data-deletion.html"],
    ["/data-deletion/", "/data-deletion.html"],
  ])("serves %s without administrator authentication", async (path, assetPath) => {
    const assets = { fetch: vi.fn(async (_request: Request) => new Response("<main>public policy</main>", { headers: { "Content-Type": "text/html; charset=utf-8" } })) };
    const response = await worker.fetch(new Request(`https://socialai.test${path}`), { ASSETS: assets } as never, {} as never);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("public policy");
    expect(assets.fetch).toHaveBeenCalledOnce();
    const assetRequest = assets.fetch.mock.calls[0]?.[0];
    expect(assetRequest && new URL(assetRequest.url).pathname).toBe(assetPath);
    expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });

  it("only serves legal pages with GET or HEAD", async () => {
    const assets = { fetch: vi.fn(async () => new Response("unused")) };
    const response = await worker.fetch(new Request("https://socialai.test/privacy", { method: "POST" }), { ASSETS: assets } as never, {} as never);
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
    expect(assets.fetch).not.toHaveBeenCalled();
  });
});
