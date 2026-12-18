import { describe, expect, it } from "vitest";
import { qualityIssues } from "../src/health";

const good = "새벽 배포가 끝나고 나서야 로그를 제대로 읽게 됐다. 8년 차가 되어도 알림은 늘 사람을 먼저 깨운다.";
describe("qualityIssues", () => {
  it("passes a normal Korean post", () => expect(qualityIssues("새벽 알림", good)).toEqual([]));
  it("flags markdown", () => expect(qualityIssues("제목", `## 소제목\n${good}`)).toContain("markdown"));
  it("flags internal document titles", () => expect(qualityIssues("README.md 정리", good)).toContain("internal_doc_title"));
  it("flags Han and foreign characters", () => expect(qualityIssues("제목", `${good} 開発`)).toContain("foreign_characters"));
  it("flags too short", () => expect(qualityIssues("제목", "짧은 글")).toContain("too_short"));
  it("flags weekday mismatch against the scheduled KST day", () => {
    const friday = "2026-12-18T08:30:00.000Z"; // KST 금요일
    expect(qualityIssues("제목", `오늘은 월요일이다. ${good}`, friday)).toContain("weekday_mismatch");
    expect(qualityIssues("제목", `오늘은 금요일이다. ${good}`, friday)).not.toContain("weekday_mismatch");
  });
});
