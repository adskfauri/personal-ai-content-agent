import { describe, expect, it } from "vitest";
import { commandScope, DEFAULT_SCOPES, parseScopes, requiredScope } from "../src/api-tokens";
import { classifyComment } from "../src/comments";

describe("API token scopes", () => {
  it("defaults to read-only and rejects unknown scopes", () => {
    expect(DEFAULT_SCOPES).toEqual(["schedule:read"]);
    expect(parseScopes(["schedule:read", "schedule:read"])).toEqual(["schedule:read"]);
    expect(parseScopes(["admin"])).toBeNull();
    expect(parseScopes([])).toBeNull();
  });
  it("maps routes to scopes and keeps dangerous routes session-only", () => {
    expect(requiredScope("GET", "/api/schedule")).toBe("schedule:read");
    expect(requiredScope("POST", "/api/schedule/reorder")).toBe("schedule:write");
    expect(requiredScope("POST", "/api/candidates/abc/retry")).toBe("publish:retry");
    expect(requiredScope("POST", "/api/candidates/abc/publish-now")).toBeNull();
    expect(requiredScope("PUT", "/api/settings")).toBeNull();
    expect(requiredScope("GET", "/api/tokens")).toBeNull();
    expect(commandScope("GET_SCHEDULE")).toBe("schedule:read");
    expect(commandScope("SCHEDULE_POST")).toBe("schedule:write");
    expect(commandScope("PUBLISH_NOW")).toBeNull();
  });
});

describe("comment classification", () => {
  it("routes purchase/collaboration comments to notify-only", () => {
    expect(classifyComment("이거 어디서 구매할 수 있나요?")).toBe("NOTIFY_ONLY");
    expect(classifyComment("협업 제안드리고 싶어요")).toBe("NOTIFY_ONLY");
    expect(classifyComment("글 잘 읽었어요, 도움 됐어요")).toBe("GENERAL");
  });
});
