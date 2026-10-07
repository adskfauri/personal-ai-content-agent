import { describe, expect, it } from "vitest";
import { COMMAND_INTENTS, parseCommandRequest, type CommandIntent } from "../src/commands";

const validRequests: Record<CommandIntent, Record<string, unknown>> = {
  REGISTER_CANDIDATE: { intent: "REGISTER_CANDIDATE", source: "현재 대화에서 실제로 배운 내용을 요약합니다." },
  SCHEDULE_POST: { intent: "SCHEDULE_POST", source: "근거가 충분한 소재입니다.", scheduledAt: "2026-10-08T20:00:00+09:00" },
  AUTO_SCHEDULE: { intent: "AUTO_SCHEDULE", source: "현재 대화에서 실제로 배운 내용을 요약합니다." },
  PUBLISH_NOW: { intent: "PUBLISH_NOW", source: "지금 게시를 요청한 소재입니다." },
  SPLIT_CONTENT: { intent: "SPLIT_CONTENT", source: "서로 다른 여러 주제가 충분히 포함되어 있는 작업 요약입니다." },
  MERGE_CONTENT: { intent: "MERGE_CONTENT", candidateIds: ["candidate-1", "candidate-2"] },
  REGENERATE_CONTENT: { intent: "REGENERATE_CONTENT", candidateId: "candidate-1", instruction: "첫 문장을 더 분명하게" },
  SKIP_CONTENT: { intent: "SKIP_CONTENT", candidateId: "candidate-1" },
  CANCEL_POST: { intent: "CANCEL_POST", dateKst: "2026-10-08", timeKst: "20:00" },
  PAUSE_AUTOMATION: { intent: "PAUSE_AUTOMATION" },
  RESUME_AUTOMATION: { intent: "RESUME_AUTOMATION" },
  GET_STATUS: { intent: "GET_STATUS" },
  GET_SCHEDULE: { intent: "GET_SCHEDULE", dateKst: "2026-10-08" },
};

describe("shared command contract", () => {
  it("recognizes every requested intent", () => {
    expect(COMMAND_INTENTS).toHaveLength(13);
    for (const intent of COMMAND_INTENTS) {
      const parsed = parseCommandRequest(validRequests[intent]);
      expect(parsed.error, intent).toBeUndefined();
      expect(parsed.command?.intent, intent).toBe(intent);
    }
  });

  it("defaults split requests to three posts and retains explicit count", () => {
    expect(parseCommandRequest(validRequests.SPLIT_CONTENT).command?.count).toBe(3);
    expect(parseCommandRequest({ ...validRequests.SPLIT_CONTENT, count: 4 }).command?.count).toBe(4);
  });

  it("accepts a bounded interval for split auto-scheduling", () => {
    const parsed = parseCommandRequest({ ...validRequests.AUTO_SCHEDULE, intervalMinutes: 30 });
    expect(parsed.error).toBeUndefined();
    expect(parsed.command).toMatchObject({ count: 3, intervalMinutes: 30 });
    expect(parseCommandRequest({ ...validRequests.AUTO_SCHEDULE, intervalMinutes: 4 }).error).toBe("invalid_interval_minutes");
    expect(parseCommandRequest({ ...validRequests.AUTO_SCHEDULE, candidateId: "candidate-1", intervalMinutes: 30 }).error)
      .toBe("interval_requires_split_source");
    expect(parseCommandRequest({ ...validRequests.SPLIT_CONTENT, intervalMinutes: 30 }).error).toBe("interval_requires_auto_schedule");
  });

  it("requires timezones for exact schedules", () => {
    expect(parseCommandRequest({ ...validRequests.SCHEDULE_POST, scheduledAt: "2026-10-08T20:00:00" }).error)
      .toBe("invalid_scheduled_at_timezone_required");
    expect(parseCommandRequest({ ...validRequests.SCHEDULE_POST, scheduledAt: "2026-10-08T20:00:00+09:00" }).error).toBeUndefined();
  });

  it("rejects unsafe or ambiguous request shapes before execution", () => {
    expect(parseCommandRequest({ intent: "PUBLISH_NOW" }).error).toBe("source_or_candidate_required");
    expect(parseCommandRequest({ ...validRequests.SPLIT_CONTENT, count: 5 }).error).toBe("invalid_split_count");
    expect(parseCommandRequest({ ...validRequests.GET_STATUS, platform: "x" }).error).toBe("unsupported_platform");
    expect(parseCommandRequest({ ...validRequests.GET_STATUS, source: "x".repeat(50_001) }).error).toBe("invalid_source");
  });
});
