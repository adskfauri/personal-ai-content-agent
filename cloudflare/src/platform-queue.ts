// Pure helpers for the multi-platform publishing queue (one row per platform post).

export const PLATFORM_MAX_ATTEMPTS = 5;
const KST = 9 * 3600000;

export type PlatformPostStatus = "Draft" | "Scheduled" | "Publishing" | "Published" | "DryRun" | "Failed" | "Cancelled";

export function idempotencyKey(platform: string, format: string, mediaIds: readonly string[]): string {
  return `${platform}:${format}:${[...mediaIds].sort().join(",")}`;
}

// 5, 10, 20, 40 minutes ... capped at 4 hours.
export function backoffMinutes(attempts: number): number {
  return Math.min(240, 5 * 2 ** Math.max(0, attempts - 1));
}

export function retryDecision(attempts: number, retryable: boolean, now: Date): { status: PlatformPostStatus; nextRetryAtUtc: string | null } {
  if (!retryable || attempts >= PLATFORM_MAX_ATTEMPTS) return { status: "Failed", nextRetryAtUtc: null };
  return { status: "Scheduled", nextRetryAtUtc: new Date(now.getTime() + backoffMinutes(attempts) * 60000).toISOString() };
}

function kstDate(value: Date): string { return new Date(value.getTime() + KST).toISOString().slice(0, 10); }

// First KST slot at least `leadMinutes` ahead whose day still has room (dailyMax) and that is not taken.
export function nextPlatformSlot(now: Date, slots: readonly string[], taken: readonly string[], dailyMax: number, leadMinutes = 10): string | null {
  const valid = [...slots].filter((slot) => /^([01]\d|2[0-3]):[0-5]\d$/.test(slot)).sort();
  if (!valid.length || dailyMax < 1) return null;
  const takenSet = new Set(taken);
  const perDay = new Map<string, number>();
  for (const iso of taken) { const day = kstDate(new Date(iso)); perDay.set(day, (perDay.get(day) ?? 0) + 1); }
  const earliest = now.getTime() + leadMinutes * 60000;
  for (let offset = 0; offset < 60; offset++) {
    const day = kstDate(new Date(now.getTime() + offset * 86400000));
    if ((perDay.get(day) ?? 0) >= dailyMax) continue;
    for (const slot of valid) {
      const iso = new Date(`${day}T${slot}:00+09:00`).toISOString();
      if (Date.parse(iso) >= earliest && !takenSet.has(iso)) return iso;
    }
  }
  return null;
}

// "오늘의 꽃" series: comment-prompt format on Tue/Thu/Sat (KST) = 3 times a week.
export function isQuestionDay(scheduledAtUtc: string): boolean {
  const day = new Date(Date.parse(scheduledAtUtc) + KST).getUTCDay();
  return day === 2 || day === 4 || day === 6;
}

export interface FlowerCaption { caption: string; hashtags: string[]; flower: string; }

function normalizeTags(value: unknown): string[] {
  const list = Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === "string")
    : typeof value === "string" ? value.split(/[\s,]+/) : [];
  return [...new Set(list.map((tag) => `#${tag.replace(/[#\s,.]/g, "")}`).filter((tag) => tag.length > 1))].slice(0, 25);
}

// First balanced {...} block that parses as JSON (models often append a second object or prose).
export function extractJsonObject(text: string): Record<string, unknown> | null {
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    let depth = 0; let inString = false; let escaped = false;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index];
      if (inString) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === "\"") inString = false; continue; }
      if (char === "\"") inString = true;
      else if (char === "{") depth += 1;
      else if (char === "}" && --depth === 0) {
        try { const value = JSON.parse(text.slice(start, index + 1)) as unknown; if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>; } catch { /* try next */ }
        break;
      }
    }
  }
  return null;
}

const SEASON_TAGS: Record<string, readonly string[]> = {
  spring: ["#봄", "#봄꽃", "#spring"], summer: ["#여름", "#여름꽃", "#summer"],
  autumn: ["#가을", "#가을꽃", "#autumn", "#fall"], winter: ["#겨울", "#겨울꽃", "#winter"],
};

export function kstSeason(iso: string): keyof typeof SEASON_TAGS {
  const month = new Date(new Date(iso).getTime() + 9 * 3600000).getUTCMonth() + 1;
  return month >= 3 && month <= 5 ? "spring" : month >= 6 && month <= 8 ? "summer" : month >= 9 && month <= 11 ? "autumn" : "winter";
}

// Keeps season hashtags of the posting season only.
export function filterSeasonTags(tags: readonly string[], season: keyof typeof SEASON_TAGS): string[] {
  const other = new Set(Object.entries(SEASON_TAGS).filter(([key]) => key !== season).flatMap(([, list]) => list.map((tag) => tag.toLowerCase())));
  return tags.filter((tag) => !other.has(tag.toLowerCase()));
}

// Accepts strict JSON, JSON inside prose/code fences, alternative key names, or plain text with inline #tags.
export function parseFlowerCaption(text: string): FlowerCaption | null {
  const value = extractJsonObject(text);
  if (value) {
    {
      const raw = [value.caption, value.content, value.text, value.body].find((item): item is string => typeof item === "string" && item.trim().length > 0) ?? "";
      const inlineTags = raw.match(/#[^\s#]+/g) ?? [];
      const caption = raw.replace(/#[^\s#]+/g, "").replace(/[ \t]+\n/g, "\n").trim();
      if (caption) return { caption, hashtags: normalizeTags([...normalizeTags(value.hashtags ?? value.tags), ...inlineTags]), flower: typeof value.flower === "string" ? value.flower.trim().slice(0, 40) : "" };
    }
  }
  const plain = text.replace(/```[a-z]*|```/g, "").trim();
  if (!plain || plain.startsWith("{")) return null;
  const tags = plain.match(/#[^\s#]+/g) ?? [];
  const caption = plain.replace(/#[^\s#]+/g, "").trim();
  return caption ? { caption, hashtags: normalizeTags(tags), flower: "" } : null;
}

export function composeInstagramCaption(value: FlowerCaption): string {
  return `${value.caption}\n\n${value.hashtags.join(" ")}`.trim();
}

// ---- 캡션 템플릿 / AI 제작 표기 ----
export interface CaptionSections { meaning: boolean; care: boolean; question: boolean; hashtags: boolean; }
export const DEFAULT_CAPTION_SECTIONS: CaptionSections = { meaning: true, care: false, question: true, hashtags: true };
export const DEFAULT_AI_NOTICE = "이미지는 AI로 제작했어요.";

export function parseCaptionSections(value: unknown): CaptionSections {
  let raw: unknown = value;
  if (typeof value === "string") { try { raw = JSON.parse(value); } catch { return DEFAULT_CAPTION_SECTIONS; } }
  const row = (raw && typeof raw === "object" ? raw : {}) as Partial<CaptionSections>;
  const pick = (key: keyof CaptionSections) => typeof row[key] === "boolean" ? row[key] as boolean : DEFAULT_CAPTION_SECTIONS[key];
  return { meaning: pick("meaning"), care: pick("care"), question: pick("question"), hashtags: pick("hashtags") };
}

/** 사진이 AI로 만든 이미지인지: 메모에 AI 표기가 있거나 분석 정보에 aiGenerated 표시가 있을 때 */
export function isAiAsset(asset: { note?: string | null; vision?: Record<string, unknown> | null; status?: string }): boolean {
  return asset.vision?.aiGenerated === true || asset.status === "Generated" || /(^|[^a-z])AI([^a-z]|$)|인공지능|AI로\s*제작|AI\s*생성/i.test(asset.note ?? "");
}

/** AI 제작 표기를 본문 끝(해시태그 앞)에 한 번만 넣는다. */
export function applyAiNotice(caption: string, aiMade: boolean, notice = DEFAULT_AI_NOTICE): string {
  if (!aiMade || !notice.trim() || /AI로\s*제작|AI\s*생성|인공지능으로/.test(caption)) return caption;
  const firstTag = caption.search(/(^|\n)\s*#[^\s#]/);
  if (firstTag < 0) return `${caption.trimEnd()}\n\n${notice.trim()}`;
  const split = caption.indexOf("#", firstTag);
  return `${caption.slice(0, split).trimEnd()}\n\n${notice.trim()}\n\n${caption.slice(split)}`.trim();
}

// ---- 대기열 잔여일 ----
export interface QueueCoverage { scheduledCount: number; lastAtUtc: string | null; daysCovered: number; }
/** 예약된 게시물이 앞으로 며칠 치(마지막 예약까지 남은 일수)인지 계산한다. */
export function queueCoverage(scheduledAtUtc: readonly string[], now: Date): QueueCoverage {
  const future = scheduledAtUtc.filter((iso) => Date.parse(iso) > now.getTime()).sort();
  const last = future.at(-1) ?? null;
  return { scheduledCount: future.length, lastAtUtc: last, daysCovered: last ? Math.max(0, (Date.parse(last) - now.getTime()) / 86400000) : 0 };
}
export const QUEUE_WARNING_DAYS = 3;
