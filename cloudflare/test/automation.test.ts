import { describe, expect, it } from "vitest";
import { backoffActive, backoffDelayMs, braveDecision, daysUntil, parseGithubExpiry, rollBraveUsage } from "../src/automation";

describe("backoff", () => {
  it("grows exponentially up to 6 hours", () => {
    expect(backoffDelayMs(0)).toBe(0); expect(backoffDelayMs(1)).toBe(600000); expect(backoffDelayMs(3)).toBe(2400000); expect(backoffDelayMs(20)).toBe(6 * 3600000);
  });
  it("skips attempts while waiting", () => {
    const now = new Date("2026-12-18T05:00:00Z");
    expect(backoffActive(2, "2026-12-18T04:50:00Z", now)).toBe(true);
    expect(backoffActive(2, "2026-12-18T04:30:00Z", now)).toBe(false);
    expect(backoffActive(0, "2026-12-18T04:59:00Z", now)).toBe(false);
  });
});
describe("brave quota", () => {
  const limits = { daily: 10, monthly: 100 };
  it("rolls counters by KST day and month", () => {
    const usage = rollBraveUsage(JSON.stringify({ day: "2026-12-17", dayCount: 9, month: "2026-12", monthCount: 50 }), "2026-12-18");
    expect(usage).toEqual({ day: "2026-12-18", dayCount: 0, month: "2026-12", monthCount: 50 });
  });
  it("blocks at the limit and throttles near it", () => {
    expect(braveDecision({ day: "d", dayCount: 10, month: "m", monthCount: 1 }, limits, null).allowed).toBe(false);
    expect(braveDecision({ day: "d", dayCount: 1, month: "m", monthCount: 100 }, limits, null).reason).toBe("monthly_limit");
    const now = new Date("2026-12-18T05:00:00Z");
    expect(braveDecision({ day: "d", dayCount: 8, month: "m", monthCount: 1 }, limits, "2026-12-18T03:00:00Z", now).allowed).toBe(false);
    expect(braveDecision({ day: "d", dayCount: 8, month: "m", monthCount: 1 }, limits, "2026-12-17T20:00:00Z", now)).toMatchObject({ allowed: true, throttled: true });
    expect(braveDecision({ day: "d", dayCount: 1, month: "m", monthCount: 1 }, limits, "2026-12-18T04:59:00Z", now).allowed).toBe(true);
  });
});
describe("github expiry", () => {
  it("parses the header", () => {
    expect(parseGithubExpiry("2027-01-02 03:04:05 UTC")).toBe("2027-01-02T03:04:05.000Z");
    expect(parseGithubExpiry(null)).toBeNull();
  });
  it("counts days", () => expect(daysUntil("2026-12-28T00:00:00Z", new Date("2026-12-18T00:00:00Z"))).toBe(10));
});

import { engagementScore, explainGraphError, performancePromptHint, summarizePerformance } from "../src/metrics";
describe("metrics helpers", () => {
  it("explains permission errors", () => {
    expect(explainGraphError(400, JSON.stringify({ error: { code: 10, message: "Application does not have permission" } }), "instagram_manage_insights")).toContain("instagram_manage_insights");
    expect(explainGraphError(401, JSON.stringify({ error: { code: 190, message: "expired" } }), "x")).toContain("재발급");
  });
  it("summarizes pillar performance and builds a hint only with enough data", () => {
    const summary = summarizePerformance([{ pillar: "A", score: 10 }, { pillar: "A", score: 20 }, { pillar: "B", score: 4 }, { pillar: null, score: 99 }]);
    expect(summary[0]).toEqual({ name: "A", posts: 2, average: 15 });
    expect(performancePromptHint(summary)).toBe("");
    const many = summarizePerformance([...Array(4).fill({ pillar: "A", score: 10 }), ...Array(2).fill({ pillar: "B", score: 2 })]);
    expect(performancePromptHint(many)).toContain("A 10점(4편)");
    expect(engagementScore({ likes: 3, replies: 1, reposts: 1, quotes: 0 })).toBe(7);
  });
});

import { isAccountWideError, parseGraphError } from "../src/metrics";
describe("graph error classification", () => {
  it("parses code/subcode/message without a token", () => {
    const err = parseGraphError(JSON.stringify({ error: { code: 100, error_subcode: 33, message: "Object with ID '1' does not exist", type: "GraphMethodException" } }));
    expect(err).toMatchObject({ code: 100, subcode: 33 });
  });
  it("treats permission/token errors as account-wide but missing objects as per-post", () => {
    expect(isAccountWideError({ code: 10, message: "Application does not have permission" }, 400)).toBe(true);
    expect(isAccountWideError({ code: 190, message: "expired" }, 400)).toBe(true);
    expect(isAccountWideError({ code: 100, message: "Object with ID '1' does not exist, cannot be loaded due to missing permissions" }, 400)).toBe(false);
    expect(isAccountWideError({ code: 100, message: "metric[views] not supported for this media" }, 400)).toBe(false);
  });
});
