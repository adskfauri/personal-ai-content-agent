export const COMMAND_INTENTS = [
  "REGISTER_CANDIDATE",
  "SCHEDULE_POST",
  "AUTO_SCHEDULE",
  "PUBLISH_NOW",
  "SPLIT_CONTENT",
  "MERGE_CONTENT",
  "REGENERATE_CONTENT",
  "SKIP_CONTENT",
  "CANCEL_POST",
  "PAUSE_AUTOMATION",
  "RESUME_AUTOMATION",
  "GET_STATUS",
  "GET_SCHEDULE",
] as const;

export type CommandIntent = (typeof COMMAND_INTENTS)[number];

export interface CommandRequest {
  intent: CommandIntent;
  sourceType?: string;
  source?: string;
  sourceId?: string;
  title?: string;
  platform: "threads";
  candidateId?: string;
  candidateIds?: string[];
  scheduledAt?: string;
  dateKst?: string;
  timeKst?: string;
  count?: number;
  intervalMinutes?: number;
  query?: string;
  style?: string;
  instruction?: string;
  sourceDisposition?: "keep" | "archive" | "exclude";
}

const MAX_SOURCE_LENGTH = 50_000;
const MAX_ID_COUNT = 6;

export function parseCommandRequest(value: unknown): { command?: CommandRequest; error?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "invalid_command" };
  const input = value as Record<string, unknown>;
  const allowedKeys = new Set(["intent", "sourceType", "source", "sourceId", "title", "platform", "candidateId", "candidateIds",
    "scheduledAt", "dateKst", "timeKst", "count", "intervalMinutes", "query", "style", "instruction", "sourceDisposition"]);
  if (Object.keys(input).some((key) => !allowedKeys.has(key))) return { error: "unsupported_command_field" };
  if (typeof input.intent !== "string" || !COMMAND_INTENTS.includes(input.intent as CommandIntent)) return { error: "unsupported_intent" };
  if (input.platform !== undefined && input.platform !== "threads") return { error: "unsupported_platform" };

  const command: CommandRequest = { intent: input.intent as CommandIntent, platform: "threads" };
  for (const key of ["sourceType", "sourceId", "title", "candidateId", "query", "style", "instruction"] as const) {
    const item = input[key];
    if (item !== undefined) {
      if (typeof item !== "string" || item.length > (key === "sourceType" ? 60 : key === "sourceId" || key === "candidateId" ? 200 : 2_000)) {
        return { error: `invalid_${key}` };
      }
      if (item.trim()) command[key] = item.trim();
    }
  }
  if (input.source !== undefined) {
    if (typeof input.source !== "string" || input.source.length > MAX_SOURCE_LENGTH) return { error: "invalid_source" };
    command.source = input.source;
  }
  if (input.candidateIds !== undefined) {
    if (!Array.isArray(input.candidateIds) || input.candidateIds.length < 1 || input.candidateIds.length > MAX_ID_COUNT
      || input.candidateIds.some((id) => typeof id !== "string" || !id.trim() || id.length > 200)) return { error: "invalid_candidate_ids" };
    command.candidateIds = [...new Set((input.candidateIds as string[]).map((id) => id.trim()))];
  }
  if (input.scheduledAt !== undefined) {
    if (typeof input.scheduledAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(input.scheduledAt)
      || Number.isNaN(Date.parse(input.scheduledAt))) return { error: "invalid_scheduled_at_timezone_required" };
    command.scheduledAt = input.scheduledAt;
  }
  if (input.dateKst !== undefined) {
    if (typeof input.dateKst !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.dateKst)
      || Number.isNaN(Date.parse(`${input.dateKst}T00:00:00+09:00`))
      || new Date(Date.parse(`${input.dateKst}T00:00:00+09:00`) + 9 * 3600000).toISOString().slice(0, 10) !== input.dateKst) return { error: "invalid_date_kst" };
    command.dateKst = input.dateKst;
  }
  if (input.timeKst !== undefined) {
    if (typeof input.timeKst !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.timeKst)) return { error: "invalid_time_kst" };
    command.timeKst = input.timeKst;
  }
  if (input.count !== undefined) {
    if (!Number.isInteger(input.count) || Number(input.count) < 2 || Number(input.count) > 4) return { error: "invalid_split_count" };
    command.count = Number(input.count);
  }
  if (input.intervalMinutes !== undefined) {
    if (!Number.isInteger(input.intervalMinutes) || Number(input.intervalMinutes) < 5 || Number(input.intervalMinutes) > 1440) {
      return { error: "invalid_interval_minutes" };
    }
    if (command.intent !== "AUTO_SCHEDULE") return { error: "interval_requires_auto_schedule" };
    command.intervalMinutes = Number(input.intervalMinutes);
    if (command.count === undefined) command.count = 3;
    if (command.candidateId) return { error: "interval_requires_split_source" };
  }
  if (input.sourceDisposition !== undefined) {
    if (!["keep", "archive", "exclude"].includes(String(input.sourceDisposition))) return { error: "invalid_source_disposition" };
    command.sourceDisposition = input.sourceDisposition as CommandRequest["sourceDisposition"];
  }

  const hasSource = Boolean(command.source?.trim() || command.sourceId || command.candidateId);
  if (["REGISTER_CANDIDATE", "SCHEDULE_POST", "AUTO_SCHEDULE", "PUBLISH_NOW", "SPLIT_CONTENT"].includes(command.intent) && !hasSource) {
    return { error: "source_or_candidate_required" };
  }
  if (command.intent === "REGENERATE_CONTENT" && !command.candidateId) return { error: "candidate_id_required" };
  if (command.intent === "MERGE_CONTENT" && !(command.candidateIds?.length || command.query)) return { error: "merge_sources_required" };
  if (command.intent === "MERGE_CONTENT" && command.candidateIds && command.candidateIds.length < 2) return { error: "merge_requires_multiple_candidates" };
  if (["CANCEL_POST", "SKIP_CONTENT"].includes(command.intent)
    && !(command.candidateId || command.candidateIds?.length || command.scheduledAt || command.dateKst || command.timeKst)) {
    return { error: "candidate_or_schedule_target_required" };
  }
  if (command.intent === "SPLIT_CONTENT" && command.count === undefined) command.count = 3;
  return { command };
}
