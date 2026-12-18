// Dashboard health helpers: source failure diagnosis, pipeline/flower checks, seasonal flowers.

export type GithubFailureKind = "rate_limit" | "auth" | "forbidden" | "other";
export interface GithubFailure { kind: GithubFailureKind; status: number; resetAtUtc: string | null; message: string; }

export function classifyGithubFailure(status: number, headers: Headers, hasToken: boolean, now = new Date()): GithubFailure {
  const remaining = headers.get("x-ratelimit-remaining");
  const resetEpoch = Number(headers.get("x-ratelimit-reset") ?? "");
  const retryAfter = Number(headers.get("retry-after") ?? "");
  let resetAtUtc: string | null = null;
  if (Number.isFinite(resetEpoch) && resetEpoch > 0) resetAtUtc = new Date(resetEpoch * 1000).toISOString();
  else if (Number.isFinite(retryAfter) && retryAfter > 0) resetAtUtc = new Date(now.getTime() + retryAfter * 1000).toISOString();
  let kind: GithubFailureKind = "other";
  if (status === 429 || (status === 403 && (remaining === "0" || retryAfter > 0))) kind = "rate_limit";
  else if (status === 401) kind = "auth";
  else if (status === 403) kind = hasToken ? "forbidden" : "rate_limit";
  if (kind === "rate_limit" && !resetAtUtc) resetAtUtc = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  const tokenState = hasToken ? "token" : "no_token";
  return { kind, status, resetAtUtc, message: `GitHub HTTP ${status} · ${kind} · ${tokenState}${resetAtUtc ? ` · 해제 ${new Date(Date.parse(resetAtUtc) + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ")} KST` : ""}` };
}

export interface IssueAdvice { cause: string; action: string; reconnect: boolean; }

export function sourceIssueAdvice(sourceType: string, lastError: string): IssueAdvice {
  if (sourceType === "GitHub") {
    const noToken = lastError.includes("no_token");
    if (lastError.includes("rate_limit")) return {
      cause: noToken ? "GitHub 토큰 없이 호출해 공용 IP 레이트리밋(시간당 60회)에 걸렸습니다." : "GitHub API 레이트리밋을 초과했습니다.",
      action: noToken ? "GitHub에서 fine-grained PAT(Public repositories 읽기 전용)를 만들어 저장소 Settings → Secrets → Actions에 SOCIALAI_GITHUB_TOKEN으로 등록하고 재배포하세요. 그 전까지는 리셋 시각까지 수집을 건너뜁니다."
        : "리셋 시각까지 자동으로 수집을 건너뜁니다. 반복되면 토큰을 새로 발급하세요.",
      reconnect: noToken };
    if (lastError.includes("auth") || lastError.includes("forbidden")) return {
      cause: "GitHub 토큰이 만료됐거나 권한이 부족합니다.",
      action: "토큰을 다시 발급(Public repositories 읽기 권한)해서 SOCIALAI_GITHUB_TOKEN 시크릿을 갱신하고 재배포하세요.", reconnect: true };
    return { cause: lastError, action: "잠시 후 자동으로 다시 시도합니다. 계속되면 GitHub 상태를 확인하세요.", reconnect: false };
  }
  return { cause: lastError, action: "다음 주기에 자동으로 다시 시도합니다. 계속되면 설정의 연결 상태를 확인하세요.", reconnect: false };
}

// Month (1-12) -> flowers in season in Korea (florist market + garden).
export const SEASONAL_FLOWERS: Record<number, readonly string[]> = {
  1: ["동백", "포인세티아", "아마릴리스", "시클라멘", "튤립", "히아신스", "수선화"],
  2: ["동백", "매화", "튤립", "히아신스", "수선화", "프리지아", "라넌큘러스"],
  3: ["매화", "산수유", "개나리", "진달래", "프리지아", "라넌큘러스", "튤립", "목련"],
  4: ["벚꽃", "튤립", "목련", "라일락", "철쭉", "라넌큘러스", "스위트피", "유채"],
  5: ["작약", "장미", "카네이션", "라일락", "은방울꽃", "아이리스", "철쭉"],
  6: ["수국", "작약", "장미", "라벤더", "안개꽃", "델피니움", "캄파눌라"],
  7: ["수국", "해바라기", "연꽃", "백합", "능소화", "리시안셔스"],
  8: ["해바라기", "연꽃", "백일홍", "리시안셔스", "무궁화", "글라디올러스"],
  9: ["코스모스", "다알리아", "구절초", "맨드라미", "용담", "리시안셔스"],
  10: ["코스모스", "국화", "다알리아", "억새", "핑크뮬리", "구절초", "맨드라미"],
  11: ["국화", "다알리아", "목화", "핑크뮬리", "억새", "동백", "스토크"],
  12: ["포인세티아", "동백", "아마릴리스", "시클라멘", "목화", "호랑가시나무", "스토크"],
};

export function kstMonth(iso: string): number { return new Date(Date.parse(iso) + 9 * 3600000).getUTCMonth() + 1; }

export function seasonalFlowers(iso: string): readonly string[] { return SEASONAL_FLOWERS[kstMonth(iso)] ?? []; }

// 2 = in season this month, 1 = in season next/previous month, 0 = otherwise.
export function seasonScore(flowerName: string | null | undefined, iso: string): number {
  if (!flowerName) return 0;
  const name = flowerName.replace(/\s/g, "");
  const month = kstMonth(iso);
  const match = (m: number) => (SEASONAL_FLOWERS[((m + 11) % 12) + 1] ?? []).some((flower) => name.includes(flower));
  if (match(month)) return 2;
  return match(month - 1) || match(month + 1) ? 1 : 0;
}

export function sortBySeason<T extends { flowerName: string | null; createdAtUtc: string }>(items: readonly T[], iso: string): T[] {
  return [...items].sort((a, b) => seasonScore(b.flowerName, iso) - seasonScore(a.flowerName, iso) || b.createdAtUtc.localeCompare(a.createdAtUtc));
}

export const PIPELINE_EMPTY_GRACE_MINUTES = 30;
export const STRANDED_FLOWER_HOURS = 6;

// ---- 게시 전 품질 게이트 ----
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
export interface QualityCheck { issues: string[]; }
/** 자동 게시 전 확인이 필요한 글인지 판정한다. 문제가 있으면 확인 필요로 돌리고 무응답 자동 게시에서 제외한다. */
export function qualityIssues(title: string, content: string, scheduledAtUtc?: string): string[] {
  const issues: string[] = [];
  const text = `${title}\n${content}`;
  if (/^\s{0,3}#{1,6}\s+\S/m.test(content) || /\*\*[^*\n]+\*\*/.test(content) || /^\s*[-*]\s+\S/m.test(content) || /```/.test(content) || /^\s*>\s+\S/m.test(content)) issues.push("markdown");
  if (/\.(md|docx?|xlsx?|pptx?|txt|json|ya?ml)\b/i.test(title) || /\b(README|AGENTS|CLAUDE)\b/.test(title) || /^(작업\s*지시|프롬프트|감사\s*결과|보고서|요청서|회의록)/.test(title.trim()) || /^\s*\[(작업|문서|내부|프롬프트)/.test(title)) issues.push("internal_doc_title");
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}\p{Script=Thai}\p{Script=Arabic}]/u.test(text)) issues.push("foreign_characters");
  const length = [...content.trim()].length;
  if (length < 40) issues.push("too_short");
  const day = scheduledAtUtc ? new Date(Date.parse(scheduledAtUtc) + 9 * 3600000).getUTCDay() : null;
  if (day !== null) {
    const mentioned = /(?:오늘은?|오늘\s*같은)\s*(월|화|수|목|금|토|일)요일/.exec(text)?.[1] ?? /^\s*(월|화|수|목|금|토|일)요일(?:\s|[,.!]|에|의|은|이|엔)/.exec(title)?.[1];
    if (mentioned && WEEKDAYS.indexOf(mentioned) !== day) issues.push("weekday_mismatch");
  }
  return issues;
}
export const QUALITY_LABELS: Record<string, string> = {
  markdown: "마크다운 문법", internal_doc_title: "내부 문서 같은 제목", foreign_characters: "한자·외국어 문자 혼입", too_short: "너무 짧음", weekday_mismatch: "요일이 예약일과 다름",
};
