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
