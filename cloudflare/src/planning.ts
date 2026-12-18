// Content planning: content pillars (topic mix targets) and a 10-day calendar.
// Pure helpers are exported for tests; the D1 access lives in index.ts.

export interface ContentPillar { name: string; keywords: string[]; target: number; }
export interface PlanningPost { id: string; title: string; content: string; topic: string; status: string; atUtc: string; channel?: string; pillar?: string; }

export const DEFAULT_PILLARS: ContentPillar[] = [
  { name: "AI 업무 자동화", keywords: ["AI", "자동화", "Claude", "GPT", "Codex", "LLM", "MCP", "STT", "에이전트", "프롬프트"], target: 40 },
  { name: "실무 삽질·디버깅", keywords: ["버그", "오류", "에러", "디버깅", "장애", "원인", "C#", "SQL", "배포", "삽질"], target: 35 },
  { name: "인프라·도구", keywords: ["Cloudflare", "Docker", "Git", "CI", "서버", "오라클", "Linux", "인프라", "무료"], target: 25 },
];

export function parsePillars(value: unknown): ContentPillar[] {
  let raw: unknown = value;
  if (typeof value === "string") { try { raw = JSON.parse(value); } catch { return DEFAULT_PILLARS; } }
  if (!Array.isArray(raw)) return DEFAULT_PILLARS;
  const pillars = raw.slice(0, 6).map((item) => {
    const row = item as Partial<ContentPillar>;
    const name = typeof row.name === "string" ? row.name.trim().slice(0, 40) : "";
    const keywords = Array.isArray(row.keywords) ? row.keywords.filter((word): word is string => typeof word === "string")
      .map((word) => word.trim().slice(0, 40)).filter(Boolean).slice(0, 30) : [];
    const target = Math.max(0, Math.min(100, Math.round(Number(row.target) || 0)));
    return { name, keywords, target };
  }).filter((pillar) => pillar.name && pillar.keywords.length);
  return pillars.length ? pillars : DEFAULT_PILLARS;
}

export function classifyPillar(text: string, pillars: readonly ContentPillar[]): string | null {
  const haystack = text.toLowerCase();
  let best: { name: string; hits: number } | null = null;
  for (const pillar of pillars) {
    const hits = pillar.keywords.reduce((sum, word) => sum + (haystack.includes(word.toLowerCase()) ? 1 : 0), 0);
    if (hits > 0 && (!best || hits > best.hits)) best = { name: pillar.name, hits };
  }
  return best?.name ?? null;
}

export interface PillarBalanceRow { name: string; target: number; count: number; actual: number; gap: number; }

// Compares the actual topic mix of recent posts with the target mix.
// gap > 0 means the pillar is under-served.
export function pillarBalance(posts: readonly PlanningPost[], pillars: readonly ContentPillar[]): { rows: PillarBalanceRow[]; unclassified: number; suggestion: string | null } {
  const counts = new Map(pillars.map((pillar) => [pillar.name, 0]));
  let unclassified = 0;
  for (const post of posts) {
    const name = post.pillar && counts.has(post.pillar) ? post.pillar : classifyPillar(`${post.topic} ${post.title} ${post.content}`, pillars);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1); else unclassified++;
  }
  const classified = [...counts.values()].reduce((sum, value) => sum + value, 0);
  const totalTarget = pillars.reduce((sum, pillar) => sum + pillar.target, 0) || 1;
  const rows = pillars.map((pillar) => {
    const count = counts.get(pillar.name) ?? 0;
    const target = Math.round(pillar.target / totalTarget * 100);
    const actual = classified ? Math.round(count / classified * 100) : 0;
    return { name: pillar.name, target, count, actual, gap: target - actual };
  });
  const under = [...rows].sort((left, right) => right.gap - left.gap)[0];
  return { rows, unclassified, suggestion: under && under.gap > 0 ? under.name : null };
}

const KST = 9 * 3600000;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export interface PlanningDay { dateKst: string; label: string; isToday: boolean; isPast: boolean; published: PlanningPost[]; scheduled: PlanningPost[]; }

export function buildCalendar(now: Date, posts: readonly PlanningPost[], daysBefore = 3, daysAfter = 6): PlanningDay[] {
  const todayKst = new Date(now.getTime() + KST).toISOString().slice(0, 10);
  const days: PlanningDay[] = [];
  for (let offset = -daysBefore; offset <= daysAfter; offset++) {
    const date = new Date(Date.parse(`${todayKst}T00:00:00Z`) + offset * 86400000);
    const dateKst = date.toISOString().slice(0, 10);
    days.push({ dateKst, label: `${date.getUTCMonth() + 1}/${date.getUTCDate()} (${WEEKDAYS[date.getUTCDay()]})`,
      isToday: offset === 0, isPast: offset < 0, published: [], scheduled: [] });
  }
  const byDate = new Map(days.map((day) => [day.dateKst, day]));
  for (const post of posts) {
    const day = byDate.get(new Date(Date.parse(post.atUtc) + KST).toISOString().slice(0, 10));
    if (!day) continue;
    (post.status === "Published" ? day.published : day.scheduled).push(post);
  }
  return days;
}
