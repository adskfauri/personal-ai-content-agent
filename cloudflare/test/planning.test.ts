import { describe, expect, it } from "vitest";
import { DEFAULT_PILLARS, buildCalendar, classifyPillar, parsePillars, pillarBalance, type PlanningPost } from "../src/planning";

const post = (id: string, text: string, status = "Published", atUtc = "2026-11-19T10:00:00Z"): PlanningPost =>
  ({ id, title: text, content: text, topic: "", status, atUtc });

describe("content planning", () => {
  it("falls back to default pillars for invalid input", () => {
    expect(parsePillars("not json")).toEqual(DEFAULT_PILLARS);
    expect(parsePillars([{ name: "", keywords: [] }])).toEqual(DEFAULT_PILLARS);
    expect(parsePillars([{ name: "A", keywords: ["x"], target: 500 }])).toEqual([{ name: "A", keywords: ["x"], target: 100 }]);
  });

  it("classifies by the pillar with the most keyword hits", () => {
    expect(classifyPillar("Claude로 STT 자동화", DEFAULT_PILLARS)).toBe("AI 업무 자동화");
    expect(classifyPillar("배포 오류 원인 찾다가 디버깅", DEFAULT_PILLARS)).toBe("실무 삽질·디버깅");
    expect(classifyPillar("점심 메뉴", DEFAULT_PILLARS)).toBeNull();
  });

  it("suggests the most under-served pillar", () => {
    const posts = [post("1", "Claude 자동화"), post("2", "GPT 프롬프트"), post("3", "LLM 에이전트"), post("4", "점심")];
    const balance = pillarBalance(posts, DEFAULT_PILLARS);
    expect(balance.unclassified).toBe(1);
    expect(balance.rows[0]).toMatchObject({ name: "AI 업무 자동화", count: 3, actual: 100 });
    expect(balance.suggestion).toBe("실무 삽질·디버깅");
  });

  it("builds a KST calendar around today", () => {
    const days = buildCalendar(new Date("2026-11-20T06:00:00Z"), [
      post("p", "어제 글", "Published", "2026-11-19T11:00:00Z"),
      post("s", "내일 예약", "Approved", "2026-11-21T10:00:00Z"),
    ]);
    expect(days).toHaveLength(10);
    expect(days.find((day) => day.isToday)?.dateKst).toBe("2026-11-20");
    expect(days.find((day) => day.dateKst === "2026-11-19")?.published.map((item) => item.id)).toEqual(["p"]);
    expect(days.find((day) => day.dateKst === "2026-11-21")?.scheduled.map((item) => item.id)).toEqual(["s"]);
  });
});
