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

export function parseFlowerCaption(text: string): FlowerCaption | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const value = JSON.parse(match[0]) as Partial<FlowerCaption> & { hashtags?: unknown };
    const caption = typeof value.caption === "string" ? value.caption.trim() : "";
    const hashtags = Array.isArray(value.hashtags) ? [...new Set(value.hashtags.filter((tag): tag is string => typeof tag === "string")
      .map((tag) => `#${tag.replace(/^#+/, "").replace(/\s+/g, "")}`).filter((tag) => tag.length > 1))].slice(0, 25) : [];
    if (!caption) return null;
    return { caption, hashtags, flower: typeof value.flower === "string" ? value.flower.trim().slice(0, 40) : "" };
  } catch { return null; }
}

export function composeInstagramCaption(value: FlowerCaption): string {
  return `${value.caption}\n\n${value.hashtags.join(" ")}`.trim();
}
