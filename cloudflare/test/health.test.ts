import { describe, expect, it } from "vitest";
import { classifyGithubFailure, seasonScore, seasonalFlowers, sortBySeason, sourceIssueAdvice } from "../src/health";

describe("classifyGithubFailure", () => {
  const now = new Date("2026-12-14T07:00:00Z");
  it("detects rate limit from headers", () => {
    const f = classifyGithubFailure(403, new Headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1797238800" }), false, now);
    expect(f.kind).toBe("rate_limit");
    expect(f.resetAtUtc).toBe(new Date(1797238800 * 1000).toISOString());
    expect(f.message).toContain("no_token");
  });
  it("treats tokenless 403 without headers as rate limit with 1h backoff", () => {
    const f = classifyGithubFailure(403, new Headers(), false, now);
    expect(f.kind).toBe("rate_limit");
    expect(f.resetAtUtc).toBe("2026-12-14T08:00:00.000Z");
  });
  it("treats 401 and token 403 as auth problems", () => {
    expect(classifyGithubFailure(401, new Headers(), true, now).kind).toBe("auth");
    expect(classifyGithubFailure(403, new Headers({ "x-ratelimit-remaining": "4000" }), true, now).kind).toBe("forbidden");
  });
});

describe("sourceIssueAdvice", () => {
  it("asks to register a token when tokenless rate limited", () => {
    const advice = sourceIssueAdvice("GitHub", "GitHub HTTP 403 · rate_limit · no_token · reset x");
    expect(advice.reconnect).toBe(true);
    expect(advice.action).toContain("SOCIALAI_GITHUB_TOKEN");
  });
  it("asks to reissue token on auth failure", () => {
    expect(sourceIssueAdvice("GitHub", "GitHub HTTP 401 · auth · token").reconnect).toBe(true);
  });
});

describe("seasonal flowers", () => {
  const december = "2026-12-14T03:00:00Z";
  it("lists December flowers", () => { expect(seasonalFlowers(december)).toContain("포인세티아"); });
  it("uses KST month boundary", () => { expect(seasonalFlowers("2026-11-30T16:00:00Z")).toContain("포인세티아"); });
  it("scores in-season, adjacent and off-season", () => {
    expect(seasonScore("빨간 동백꽃", december)).toBe(2);
    expect(seasonScore("튤립", december)).toBe(1);
    expect(seasonScore("해바라기", december)).toBe(0);
    expect(seasonScore(null, december)).toBe(0);
  });
  it("sorts seasonal photos first, then newest", () => {
    const items = [
      { flowerName: "해바라기", createdAtUtc: "2026-12-10T00:00:00Z" },
      { flowerName: "포인세티아", createdAtUtc: "2026-12-01T00:00:00Z" },
      { flowerName: null, createdAtUtc: "2026-12-12T00:00:00Z" },
    ];
    expect(sortBySeason(items, december).map((item) => item.flowerName)).toEqual(["포인세티아", null, "해바라기"]);
  });
});
