// 전면 자동화용 순수 헬퍼: 백오프, Brave 무료 한도, GitHub 토큰 메타.

export const SOURCE_FAILURE_WARN_AT = 3;
export const EXPIRY_WARN_DAYS = 14;

/** 연속 실패 n회 뒤 다음 시도까지 기다릴 시간(지수 백오프, 최대 6시간). */
export function backoffDelayMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(6 * 3600000, 10 * 60000 * 2 ** (failures - 1));
}
export function backoffActive(failures: number, lastAttemptAtUtc: string | null, now = new Date()): boolean {
  if (!failures || !lastAttemptAtUtc) return false;
  return now.getTime() < Date.parse(lastAttemptAtUtc) + backoffDelayMs(failures);
}

export interface BraveUsage { day: string; dayCount: number; month: string; monthCount: number; }
export interface BraveLimits { daily: number; monthly: number; }
export const DEFAULT_BRAVE_LIMITS: BraveLimits = { daily: 30, monthly: 900 };

export function rollBraveUsage(raw: string, kstDate: string): BraveUsage {
  let value: Partial<BraveUsage> = {}; try { value = JSON.parse(raw) as Partial<BraveUsage>; } catch { /* empty */ }
  const month = kstDate.slice(0, 7);
  return { day: kstDate, dayCount: value.day === kstDate ? Number(value.dayCount) || 0 : 0, month, monthCount: value.month === month ? Number(value.monthCount) || 0 : 0 };
}
/** 무료 한도 보호: 한도에 닿으면 중단, 80%부터는 호출 간격을 6시간으로 늘린다. */
export function braveDecision(usage: BraveUsage, limits: BraveLimits, lastCallAtUtc: string | null, now = new Date()): { allowed: boolean; reason: string | null; throttled: boolean } {
  if (usage.monthCount >= limits.monthly) return { allowed: false, reason: "monthly_limit", throttled: true };
  if (usage.dayCount >= limits.daily) return { allowed: false, reason: "daily_limit", throttled: true };
  const near = usage.monthCount >= limits.monthly * 0.8 || usage.dayCount >= limits.daily * 0.8;
  if (near && lastCallAtUtc && now.getTime() - Date.parse(lastCallAtUtc) < 6 * 3600000) return { allowed: false, reason: "throttled_near_limit", throttled: true };
  return { allowed: true, reason: null, throttled: near };
}

/** GitHub `github-authentication-token-expiration` 헤더(예: "2027-01-02 03:04:05 UTC") → ISO */
export function parseGithubExpiry(value: string | null): string | null {
  if (!value) return null;
  const parsed = Date.parse(value.replace(" UTC", "Z").replace(" ", "T"));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}
export function daysUntil(iso: string | null | undefined, now = new Date()): number | null {
  if (!iso) return null; const time = Date.parse(iso); return Number.isFinite(time) ? (time - now.getTime()) / 86400000 : null;
}
