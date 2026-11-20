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
  return [...new Set(list.map((tag) => `#${tag.replace(/^#+/, "").replace(/\s+/g, "")}`).filter((tag) => tag.length > 1))].slice(0, 25);
}

// Accepts strict JSON, JSON inside prose/code fences, alternative key names, or plain text with inline #tags.
export function parseFlowerCaption(text: string): FlowerCaption | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const value = JSON.parse(match[0]) as Record<string, unknown>;
      const raw = [value.caption, value.content, value.text, value.body].find((item): item is string => typeof item === "string" && item.trim().length > 0) ?? "";
      const inlineTags = raw.match(/#[^\s#]+/g) ?? [];
      const caption = raw.replace(/#[^\s#]+/g, "").replace(/[ \t]+\n/g, "\n").trim();
      if (caption) return { caption, hashtags: normalizeTags([...normalizeTags(value.hashtags ?? value.tags), ...inlineTags]), flower: typeof value.flower === "string" ? value.flower.trim().slice(0, 40) : "" };
    } catch { /* fall through to plain text */ }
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
