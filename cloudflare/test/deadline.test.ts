import { describe, expect, it } from "vitest";
import { aiClicheIssues, deadlinePhase, effectiveDeadlineKst, isKstRestDay, kstDateOf, pickDeadlineCandidate, pickDeadlineSlot } from "../src/deadline";

const kst = (value: string) => new Date(`${value}+09:00`);

describe("deadline autopilot helpers", () => {
  it("moves through before, reminder and due around 17:30 KST", () => {
    expect(deadlinePhase(kst("2026-11-20T16:59:00"), "17:30")).toBe("before");
    expect(deadlinePhase(kst("2026-11-20T17:00:00"), "17:30")).toBe("reminder");
    expect(deadlinePhase(kst("2026-11-20T17:29:59"), "17:30")).toBe("reminder");
    expect(deadlinePhase(kst("2026-11-20T17:30:00"), "17:30")).toBe("due");
    expect(deadlinePhase(kst("2026-11-20T23:50:00"), "17:30")).toBe("due");
    expect(deadlinePhase(kst("2026-11-20T00:10:00"), "17:30")).toBe("before");
  });

  it("uses the KST calendar date, not UTC", () => {
    expect(kstDateOf(kst("2026-11-21T00:30:00"))).toBe("2026-11-21");
  });

  it("picks the first free evening slot today", () => {
    const now = kst("2026-11-20T17:30:00");
    const occupied = new Set([kst("2026-11-20T18:00:00").toISOString()]);
    expect(pickDeadlineSlot(now, ["18:00", "19:00", "20:00"], occupied)).toBe(kst("2026-11-20T19:00:00").toISOString());
  });

  it("falls back to a near time when today's slots have passed, but never tomorrow", () => {
    expect(pickDeadlineSlot(kst("2026-11-20T21:02:00"), ["18:00", "19:00"], new Set())).toBe(kst("2026-11-20T21:20:00").toISOString());
    expect(pickDeadlineSlot(kst("2026-11-20T23:50:00"), ["18:00"], new Set())).toBeNull();
  });

  it("flags typical AI phrasing", () => {
    expect(aiClicheIssues("여러분 오늘은 Docker를 알아보겠습니다. 결론적으로 중요합니다.")).toEqual(
      expect.arrayContaining(["여러분", "알아보겠습니다", "결론적으로", "중요합니다"]));
    expect(aiClicheIssues("배포 스크립트에서 캐시 키를 잘못 잡아서 30분 날렸다.\n다음엔 lockfile 해시부터 본다.")).toEqual([]);
  });

  it("prefers the user's own candidate over autopilot output and skips AI-sounding text", () => {
    const base = { content: "캐시 키를 잘못 잡아서 30분 날렸다.", createdAtUtc: "2026-11-20T00:00:00Z" };
    const picked = pickDeadlineCandidate([
      { ...base, id: "auto", autopilotGenerated: true, contentScore: 95 },
      { ...base, id: "mine", autopilotGenerated: false, contentScore: 70 },
      { ...base, id: "cliche", autopilotGenerated: false, contentScore: 99, content: "여러분 꼭 해보세요" },
    ]);
    expect(picked?.id).toBe("mine");
    expect(pickDeadlineCandidate([{ ...base, id: "low", autopilotGenerated: false, contentScore: 10 }])).toBeNull();
  });
});

describe("rest-day deadline", () => {
  it("treats weekends and public holidays as rest days", () => {
    expect(isKstRestDay(kst("2026-11-21T10:00:00"))).toBe(true); // Sat
    expect(isKstRestDay(kst("2026-11-23T10:00:00"))).toBe(false); // Mon
    expect(isKstRestDay(kst("2026-12-25T10:00:00"))).toBe(true); // Christmas (Fri)
    expect(isKstRestDay(kst("2027-02-09T10:00:00"))).toBe(true); // substitute holiday
  });
  it("picks the rest-day time on rest days", () => {
    expect(effectiveDeadlineKst(kst("2026-11-21T10:00:00"), "17:30", "11:30")).toBe("11:30");
    expect(effectiveDeadlineKst(kst("2026-11-23T10:00:00"), "17:30", "11:30")).toBe("17:30");
    expect(effectiveDeadlineKst(kst("2026-11-21T10:00:00"), "17:30", "bad")).toBe("11:30");
  });
});
