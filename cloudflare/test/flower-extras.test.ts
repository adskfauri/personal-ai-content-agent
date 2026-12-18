import { describe, expect, it } from "vitest";
import { applyAiNotice, isAiAsset, parseCaptionSections, queueCoverage } from "../src/platform-queue";

describe("AI notice", () => {
  const caption = "🌸 오늘의 꽃 · 수국\n\n비 온 뒤의 수국.\n\n#수국 #꽃스타그램";
  it("inserts the notice before hashtags once", () => {
    const out = applyAiNotice(caption, true);
    expect(out).toContain("이미지는 AI로 제작했어요.\n\n#수국");
    expect(applyAiNotice(out, true)).toBe(out);
  });
  it("does nothing for photos", () => expect(applyAiNotice(caption, false)).toBe(caption));
  it("detects AI assets by note or flag", () => {
    expect(isAiAsset({ note: "AI 카드 12/18" })).toBe(true);
    expect(isAiAsset({ note: "동네 공원", vision: {} })).toBe(false);
    expect(isAiAsset({ vision: { aiGenerated: true } })).toBe(true);
  });
});
describe("caption sections", () => {
  it("defaults and overrides", () => {
    expect(parseCaptionSections("")).toEqual({ meaning: true, care: false, question: true, hashtags: true });
    expect(parseCaptionSections('{"care":true,"hashtags":false}')).toMatchObject({ care: true, hashtags: false, meaning: true });
  });
});
describe("queueCoverage", () => {
  const now = new Date("2026-12-18T05:00:00Z");
  it("counts days until the last scheduled post", () => {
    const c = queueCoverage(["2026-12-18T11:30:00Z", "2026-12-21T03:30:00Z", "2026-12-10T00:00:00Z"], now);
    expect(c.scheduledCount).toBe(2);
    expect(c.daysCovered).toBeCloseTo(2.94, 1);
  });
  it("is zero when empty", () => expect(queueCoverage([], now)).toEqual({ scheduledCount: 0, lastAtUtc: null, daysCovered: 0 }));
});
