import { describe, expect, it, vi } from "vitest";
import { InstagramPublisher, PlatformError, clampCaption } from "../src/instagram";
import { backoffMinutes, composeInstagramCaption, extractJsonObject, filterSeasonTags, idempotencyKey, isQuestionDay, kstSeason, nextPlatformSlot, parseFlowerCaption, retryDecision } from "../src/platform-queue";

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function graphMock(statusSequence: string[] = ["FINISHED"]) {
  const calls: Array<{ method: string; url: string; body: string }> = [];
  let container = 0; let polls = 0;
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); const method = init?.method ?? "GET"; const body = init?.body ? String(init.body) : "";
    calls.push({ method, url, body });
    if (url.includes("content_publishing_limit")) return ok({ data: [{ quota_usage: 1, config: { quota_total: 50 } }] });
    if (url.includes("/media_publish")) return ok({ id: "post-1" });
    if (method === "POST" && url.endsWith("/media")) return ok({ id: `c${++container}` });
    if (url.includes("fields=status_code")) return ok({ status_code: statusSequence[Math.min(polls++, statusSequence.length - 1)] });
    if (url.includes("fields=permalink")) return ok({ permalink: "https://instagram.com/p/x" });
    return new Response("{}", { status: 404 });
  });
  return { fetcher: fetcher as unknown as typeof fetch, calls };
}

describe("Instagram publisher", () => {
  it("publishes a single image via container -> status -> media_publish", async () => {
    const { fetcher, calls } = graphMock(["IN_PROGRESS", "FINISHED"]);
    const publisher = new InstagramPublisher({ token: "t", igUserId: "17841400000000000", fetcher, sleep: async () => {} });
    await expect(publisher.publish({ imageUrls: ["https://x/media/a.jpg"], caption: "꽃" })).resolves.toEqual({ id: "post-1", permalink: "https://instagram.com/p/x" });
    expect(calls.filter((call) => call.method === "POST").map((call) => call.url.split("/").pop())).toEqual(["media", "media_publish"]);
    expect(calls.find((call) => call.method === "POST")?.body).toContain("image_url=");
  });

  it("builds a carousel from child containers", async () => {
    const { fetcher, calls } = graphMock();
    const publisher = new InstagramPublisher({ token: "t", igUserId: "17841400000000000", fetcher, sleep: async () => {} });
    await publisher.publish({ imageUrls: ["https://x/a.jpg", "https://x/b.jpg"], caption: "꽃" });
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts).toHaveLength(4);
    expect(posts[0]?.body).toContain("is_carousel_item=true");
    expect(posts[2]?.body).toContain("media_type=CAROUSEL");
    expect(posts[2]?.body).toContain("children=c1%2Cc2");
  });

  it("stops before publishing when the 24h cap is used up", async () => {
    const fetcher = vi.fn(async () => ok({ data: [{ quota_usage: 50, config: { quota_total: 50 } }] })) as unknown as typeof fetch;
    const publisher = new InstagramPublisher({ token: "t", igUserId: "17841400000000000", fetcher });
    await expect(publisher.publish({ imageUrls: ["https://x/a.jpg"], caption: "x" })).rejects.toMatchObject({ code: "instagram_publishing_limit_reached", retryable: true });
  });

  it("marks Meta rate limits retryable and validation errors final", async () => {
    const make = (status: number, code: number) => new InstagramPublisher({ token: "t", igUserId: "17841400000000000",
      fetcher: (async () => new Response(JSON.stringify({ error: { code, message: "m" } }), { status })) as unknown as typeof fetch });
    await expect(make(400, 4).account()).rejects.toMatchObject({ retryable: true });
    await expect(make(400, 100).account()).rejects.toMatchObject({ retryable: false });
    expect(() => new InstagramPublisher({ token: "", igUserId: "1" })).toThrow(PlatformError);
  });

  it("limits hashtags to 30 and caption length to 2,200", () => {
    const caption = clampCaption(`본문 ${Array.from({ length: 40 }, (_, index) => `#t${index}`).join(" ")}`);
    expect(caption.match(/#/g)).toHaveLength(30);
    expect([...clampCaption("가".repeat(3000))]).toHaveLength(2200);
  });
});

describe("platform queue helpers", () => {
  it("creates order-independent idempotency keys", () => {
    expect(idempotencyKey("INSTAGRAM", "CAROUSEL", ["b", "a"])).toBe(idempotencyKey("INSTAGRAM", "CAROUSEL", ["a", "b"]));
  });

  it("backs off exponentially and gives up after 5 attempts", () => {
    expect([1, 2, 3, 4, 10].map(backoffMinutes)).toEqual([5, 10, 20, 40, 240]);
    const now = new Date("2026-11-20T00:00:00Z");
    expect(retryDecision(1, true, now)).toEqual({ status: "Scheduled", nextRetryAtUtc: "2026-11-20T00:05:00.000Z" });
    expect(retryDecision(5, true, now).status).toBe("Failed");
    expect(retryDecision(1, false, now).status).toBe("Failed");
  });

  it("finds the next KST slot respecting the daily maximum", () => {
    const now = new Date("2026-11-20T03:00:00Z"); // 12:00 KST
    expect(nextPlatformSlot(now, ["12:30", "20:30"], [], 2)).toBe("2026-11-20T03:30:00.000Z");
    expect(nextPlatformSlot(now, ["12:30", "20:30"], ["2026-11-20T03:30:00.000Z", "2026-11-20T11:30:00.000Z"], 2)).toBe("2026-11-21T03:30:00.000Z");
    expect(nextPlatformSlot(now, ["12:30", "20:30"], ["2026-11-20T03:30:00.000Z"], 1)).toBe("2026-11-21T03:30:00.000Z");
  });

  it("uses Tue/Thu/Sat for comment-prompt posts", () => {
    expect(isQuestionDay("2026-11-17T03:00:00Z")).toBe(true); // Tue
    expect(isQuestionDay("2026-11-18T03:00:00Z")).toBe(false); // Wed
  });

  it("parses and composes AI captions", () => {
    const parsed = parseFlowerCaption('```json\n{"flower":"수국","caption":"🌸 오늘의 꽃 · 수국","hashtags":["수국","#flower","flower","꽃 스타그램"]}\n```');
    expect(parsed).toEqual({ flower: "수국", caption: "🌸 오늘의 꽃 · 수국", hashtags: ["#수국", "#flower", "#꽃스타그램"] });
    expect(composeInstagramCaption(parsed!)).toBe("🌸 오늘의 꽃 · 수국\n\n#수국 #flower #꽃스타그램");
    expect(parseFlowerCaption("plain caption #a")).toEqual({ caption: "plain caption", hashtags: ["#a"], flower: "" });
    expect(parseFlowerCaption('{"x":1}')).toBeNull();
  });
});

describe("caption hygiene", () => {
  it("extracts the first JSON object even when more text follows", () => {
    expect(extractJsonObject('{"flower":"장미","note":"a}b"}\n{"x":1}')).toEqual({ flower: "장미", note: "a}b" });
    expect(extractJsonObject("no json")).toBeNull();
  });
  it("keeps only the posting season's tags", () => {
    expect(kstSeason("2026-11-21T06:00:00Z")).toBe("autumn");
    expect(kstSeason("2026-12-21T06:00:00Z")).toBe("winter");
    expect(filterSeasonTags(["#장미", "#봄", "#가을", "#Winter", "#꽃"], "autumn")).toEqual(["#장미", "#가을", "#꽃"]);
  });
});
