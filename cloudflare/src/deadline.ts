// Daily "deadline autopilot": if nothing is scheduled or published for today (KST)
// by the configured deadline, pick the best pending candidate and schedule it.
// Pure helpers live here so they can be unit tested without D1.

export const DEFAULT_DEADLINE_KST = "17:30";
export const DEADLINE_REMINDER_MINUTES = 30;
export const DEADLINE_RECOVERY_DELAY_MINUTES = 10;
const KST_OFFSET_MS = 9 * 3600000;

export function isValidKstTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function kstDateOf(now: Date): string {
  return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export const DEFAULT_REST_DAY_DEADLINE_KST = "11:30";

// Korean public holidays incl. substitute holidays (우주항공청 월력요항). Extend yearly.
export const KR_PUBLIC_HOLIDAYS: ReadonlySet<string> = new Set([
  "2026-01-01", "2026-02-16", "2026-02-17", "2026-02-18", "2026-03-01", "2026-03-02", "2026-05-01", "2026-05-05",
  "2026-05-24", "2026-05-25", "2026-06-03", "2026-06-06", "2026-07-17", "2026-08-15", "2026-08-17", "2026-09-24",
  "2026-09-25", "2026-09-26", "2026-10-03", "2026-10-05", "2026-10-09", "2026-12-25",
  "2027-01-01", "2027-02-06", "2027-02-07", "2027-02-08", "2027-02-09", "2027-03-01", "2027-05-01", "2027-05-03",
  "2027-05-05", "2027-05-13", "2027-06-06", "2027-07-17", "2027-07-19", "2027-08-15", "2027-08-16", "2027-09-14",
  "2027-09-15", "2027-09-16", "2027-10-03", "2027-10-04", "2027-10-09", "2027-10-11", "2027-12-25", "2027-12-27",
]);

export function isKstRestDay(now: Date): boolean {
  const day = new Date(now.getTime() + KST_OFFSET_MS).getUTCDay();
  return day === 0 || day === 6 || KR_PUBLIC_HOLIDAYS.has(kstDateOf(now));
}

export function effectiveDeadlineKst(now: Date, weekdayKst: string, restDayKst: string): string {
  const pick = isKstRestDay(now) ? restDayKst : weekdayKst;
  const fallback = isKstRestDay(now) ? DEFAULT_REST_DAY_DEADLINE_KST : DEFAULT_DEADLINE_KST;
  return isValidKstTime(pick) ? pick : fallback;
}

export function kstTimeToUtc(kstDate: string, time: string): Date {
  return new Date(`${kstDate}T${time}:00+09:00`);
}

export type DeadlinePhase = "before" | "reminder" | "due";

export function deadlinePhase(now: Date, deadlineKst: string): DeadlinePhase {
  const deadline = kstTimeToUtc(kstDateOf(now), isValidKstTime(deadlineKst) ? deadlineKst : DEFAULT_DEADLINE_KST).getTime();
  if (now.getTime() >= deadline) return "due";
  if (now.getTime() >= deadline - DEADLINE_REMINDER_MINUTES * 60000) return "reminder";
  return "before";
}

// First default slot later today that is at least `leadMinutes` away and free.
// Falls back to now + leadMinutes (rounded up to 5 minutes) when today's slots are gone,
// as long as it is still the same KST day.
export function pickDeadlineSlot(now: Date, slots: readonly string[], occupiedUtc: ReadonlySet<string>, leadMinutes = 15): string | null {
  const today = kstDateOf(now);
  const earliest = now.getTime() + leadMinutes * 60000;
  const sorted = [...slots].filter(isValidKstTime).sort();
  for (const slot of sorted) {
    const value = kstTimeToUtc(today, slot);
    if (value.getTime() < earliest) continue;
    const iso = value.toISOString();
    if (!occupiedUtc.has(iso)) return iso;
  }
  const step = 5 * 60000;
  for (let probe = Math.ceil(earliest / step) * step; kstDateOf(new Date(probe)) === today; probe += step) {
    const iso = new Date(probe).toISOString();
    if (!occupiedUtc.has(iso)) return iso;
  }
  return null;
}

// Phrases that make a post read like generic AI output rather than a working developer.
const AI_CLICHES: ReadonlyArray<[RegExp, string]> = [
  [/여러분/, "여러분"],
  [/[~]?해\s?보세요[.!]?$/m, "~해보세요"],
  [/알아보겠습니다|알아볼까요|살펴보겠습니다|살펴볼까요/, "알아보겠습니다"],
  [/결론적으로|요약하자면|정리하자면/, "결론적으로"],
  [/중요합니다[.!]|매우 중요/, "중요합니다"],
  [/도움이 되(셨|었)길|도움이 되길/, "도움이 되길"],
  [/게임\s?체인저|혁신적인|획기적인/, "과장 표현"],
  [/첫째[,\s].*둘째[,\s].*셋째/s, "첫째·둘째·셋째"],
  [/어떻게 생각하시나요\?|여러분의 생각은/, "억지 질문"],
  [/#\S+\s+#\S+\s+#\S+/, "해시태그 나열"],
  [/[\u{1F300}-\u{1FAFF}\u{2705}\u{2728}]{2,}/u, "이모지 연속"],
];

export function aiClicheIssues(text: string): string[] {
  return AI_CLICHES.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
}

export interface DeadlineCandidate {
  id: string;
  autopilotGenerated: boolean;
  contentScore: number;
  content: string;
  createdAtUtc: string;
}

// Prefer the user's own (non-autopilot) candidates, then score, then newest.
// Candidates that read like AI boilerplate are skipped.
// `preferred` lets the caller favour a candidate (e.g. the under-served content pillar).
export function pickDeadlineCandidate<T extends DeadlineCandidate>(items: readonly T[], minimumScore = 50, preferred: (item: T) => boolean = () => false): T | null {
  const eligible = items.filter((item) => item.contentScore >= minimumScore && aiClicheIssues(item.content).length === 0);
  eligible.sort((left, right) => Number(left.autopilotGenerated) - Number(right.autopilotGenerated)
    || Number(preferred(right)) - Number(preferred(left))
    || right.contentScore - left.contentScore
    || right.createdAtUtc.localeCompare(left.createdAtUtc));
  return eligible[0] ?? null;
}
