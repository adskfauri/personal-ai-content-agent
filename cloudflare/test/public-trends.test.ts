import { describe, expect, it, vi } from "vitest";
import { fetchPublicTrends } from "../src/public-trends";

describe("official public trend adapters", () => {
  it("collects Hacker News, arXiv and Cloudflare items while cleaning feed HTML", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/topstories.json")) return Response.json([101, 102]);
      if (url.endsWith("/item/101.json")) return Response.json({ id: 101, type: "story", title: "New LLM tooling", url: "https://example.com/llm", time: 1_800_000_000, score: 42, descendants: 8 });
      if (url.endsWith("/item/102.json")) return Response.json({ id: 102, type: "story", title: "Release a compiler", url: "https://example.com/compiler", time: 1_800_000_001, score: 9, descendants: 2 });
      if (url.includes("export.arxiv.org")) return new Response(`<rss><channel><item><title>Paper &amp; Models</title><description><![CDATA[<p>Abstract text <script>bad()</script><b>kept</b></p>]]></description><link>https://arxiv.org/abs/2601.12345</link><pubDate>Thu, 15 Oct 2026 12:00:00 GMT</pubDate><category>cs.AI</category></item><item><title>Bad Link</title><link>javascript:alert(1)</link></item></channel></rss>`, { headers: { "content-type": "application/rss+xml" } });
      if (url.includes("developers.cloudflare.com")) return new Response(`<feed><entry><title>Workers AI update</title><summary>New <em>inference</em> capability</summary><link href="https://developers.cloudflare.com/changelog/example"/><updated>2026-10-15T09:00:00Z</updated></entry></feed>`, { headers: { "content-type": "application/atom+xml" } });
      return new Response("not found", { status: 404 });
    });

    const result = await fetchPublicTrends(fetcher as typeof fetch);
    expect(result.items).toHaveLength(4);
    expect(result.sources).toEqual([
      { sourceKey: "hackernews", sourceName: "Hacker News", ok: true, count: 2 },
      { sourceKey: "arxiv", sourceName: "arXiv", ok: true, count: 1 },
      { sourceKey: "cloudflare", sourceName: "Cloudflare", ok: true, count: 1 },
    ]);
    expect(result.items.find((item) => item.sourceKey === "arxiv")).toMatchObject({
      title: "Paper & Models", category: "AI", description: "Abstract text kept",
      permalink: "https://arxiv.org/abs/2601.12345", publishedAtUtc: "2026-10-15T12:00:00.000Z",
    });
    expect(result.items.find((item) => item.sourceKey === "cloudflare")).toMatchObject({
      title: "Workers AI update", description: "New inference capability", category: "AI",
    });
    expect(result.items.find((item) => item.permalink === "https://example.com/compiler")?.category).toBe("DEVELOPMENT");
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it("keeps healthy sources available when one upstream feed fails", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/topstories.json")) return Response.json([]);
      if (url.includes("export.arxiv.org")) return new Response("unavailable", { status: 503 });
      return new Response(`<rss><channel><item><title>AI update</title><link>https://developers.cloudflare.com/changelog/ai</link><pubDate>Wed, 14 Oct 2026 00:00:00 GMT</pubDate></item></channel></rss>`);
    });
    const result = await fetchPublicTrends(fetcher as typeof fetch);
    expect(result.items).toHaveLength(1);
    expect(result.sources.map((source) => source.ok)).toEqual([true, false, true]);
  });

  it("rejects unsafe and non-HTTPS links from public feeds", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/topstories.json")) return Response.json([1]);
      if (url.endsWith("/item/1.json")) return Response.json({ id: 1, type: "story", title: "bad", url: "http://127.0.0.1/private", time: 1_800_000_000 });
      if (url.includes("export.arxiv.org")) return new Response(`<rss><item><title>Unsafe</title><link>https://localhost/admin</link></item></rss>`);
      return new Response(`<rss><item><title>Unsafe</title><link>javascript:alert(1)</link></item></rss>`);
    });
    const result = await fetchPublicTrends(fetcher as typeof fetch);
    expect(result.items).toEqual([]);
    expect(result.sources.every((source) => source.ok)).toBe(true);
  });
});
