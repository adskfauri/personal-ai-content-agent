import { describe, expect, it } from "vitest";
import { canTransition, isPublishEligible, resolveKstSlotUtc, sanitize, type Candidate } from "../src/core";

function candidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    id: "candidate-1",
    topic: "Architecture",
    content: "safe content",
    scheduledAtUtc: "2026-10-06T09:00:00.000Z",
    status: "Pending",
    risk: "Safe",
    contentScore: 70,
    privacyScore: 0,
    sourceActivityIds: ["activity-1"],
    generationType: "Original",
    parentCandidateIds: [],
    createdAtUtc: "2026-10-06T08:00:00.000Z",
    updatedAtUtc: "2026-10-06T08:00:00.000Z",
    promptOption: null,
    lastPublishResult: null,
    correlationId: null,
    ...overrides,
  };
}

describe("privacy sanitizer", () => {
  it("masks secrets and internal identifiers and fails closed", () => {
    const result = sanitize("dbo.usp_USER token=abcdefghijklmnop http://localhost/admin");
    expect(result.risk).toBe("Sensitive");
    expect(result.privacyScore).toBeGreaterThanOrEqual(40);
    expect(result.sanitizedContent).not.toContain("abcdefghijklmnop");
    expect(result.sanitizedContent).not.toContain("usp_USER");
  });

  it("keeps generalized technical learning safe", () => {
    expect(sanitize("ASP.NET 의존성을 인터페이스로 분리했다.")).toMatchObject({
      risk: "Safe",
      privacyScore: 0,
    });
  });

  it("masks blocked terms without case sensitivity", () => {
    const result = sanitize("InternalProject is private", ["internalproject"]);
    expect(result.sanitizedContent).toBe("[PRIVATE_TERM] is private");
    expect(result.risk).toBe("Blocked");
  });
});

describe("publication gate", () => {
  it.each(["Pending", "Rejected", "Published", "Failed"] as const)("blocks %s", (status) => {
    expect(isPublishEligible(candidate({ status }), new Date("2026-10-06T10:00:00Z"))).toBe(false);
  });

  it("allows only an approved, due, safe candidate", () => {
    expect(isPublishEligible(candidate({ status: "Approved" }), new Date("2026-10-06T10:00:00Z"))).toBe(true);
    expect(isPublishEligible(candidate({ status: "Approved", risk: "Sensitive" }), new Date("2026-10-06T10:00:00Z"))).toBe(false);
    expect(isPublishEligible(candidate({ status: "Approved" }), new Date("2026-10-06T08:00:00Z"))).toBe(false);
  });

  it("uses fail-closed transitions", () => {
    expect(canTransition("Pending", "Approved")).toBe(true);
    expect(canTransition("Pending", "Rejected")).toBe(true);
    expect(canTransition("Rejected", "Approved")).toBe(false);
    expect(canTransition("Rejected", "Pending")).toBe(true);
    expect(canTransition("Approved", "Pending")).toBe(true);
    expect(canTransition("Failed", "Approved")).toBe(true);
    expect(canTransition("Published", "Pending")).toBe(false);
  });
});

describe("KST schedule", () => {
  it("converts evening KST slots to UTC", () => {
    const now = new Date("2026-10-06T08:30:00Z");
    expect(resolveKstSlotUtc(now, "18:00")).toBe("2026-10-06T09:00:00.000Z");
    expect(resolveKstSlotUtc(now, "21:00")).toBe("2026-10-06T12:00:00.000Z");
  });
});
