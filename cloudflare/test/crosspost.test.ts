import { describe, expect, it } from "vitest";
import { crosspostCaption } from "../src/crosspost";

describe("crosspost caption", () => {
  it("keeps the Threads text and appends default tags without duplicates", () => {
    const caption = crosspostCaption("버그 잡을 때 습관 하나\n#개발자");
    expect(caption.startsWith("버그 잡을 때 습관 하나")).toBe(true);
    expect(caption.match(/#개발자(\s|$)/g)?.length).toBe(1);
    expect(caption).toContain("#프로그래머");
  });
});
