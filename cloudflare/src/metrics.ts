// 일 단위 팔로워 추이와 게시물별 성과 수집. 권한이 막히면 정확한 이유를 상태 화면에 남긴다.
import { INSTAGRAM_GRAPH } from "./instagram";

export interface MetricsEnv {
  DB: D1Database; THREADS_ACCESS_TOKEN?: string; INSTAGRAM_ACCESS_TOKEN?: string; INSTAGRAM2_ACCESS_TOKEN?: string;
}
type Report = (sourceType: string, count: number, error: string | null, detail: string | null) => Promise<void>;
type Fetcher = typeof fetch;

export const ACCOUNTS = {
  THREADS: { label: "Threads (개발)", platform: "THREADS" },
  IG_FLOWER: { label: "인스타 · 오늘의 꽃", platform: "INSTAGRAM" },
  IG_DEV: { label: "인스타 · 개발", platform: "INSTAGRAM" },
} as const;
export type AccountKey = keyof typeof ACCOUNTS;

const clean = (token: string | undefined) => (token ?? "").trim().replace(/^Bearer\s+/i, "").replace(/^["']|["']$/g, "").trim();
const kst = (date: Date) => new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 10);

/** Graph API 오류를 사람이 조치할 수 있는 문장으로 바꾼다. */
export function explainGraphError(status: number, body: string, needed: string): string {
  let code: number | undefined; let message = "";
  try { const parsed = JSON.parse(body) as { error?: { code?: number; message?: string } }; code = parsed.error?.code; message = parsed.error?.message ?? ""; } catch { /* ignore */ }
  if (code === 190) return `토큰 만료·무효 (code 190) — 토큰 재발급 필요`;
  if (code === 10 || code === 200 || code === 3 || /permission|scope|not authorized|capability/i.test(message)) return `권한 부족 (code ${code ?? "?"}) — ${needed} 권한이 필요합니다. ${message.slice(0, 120)}`;
  return `HTTP ${status}${code ? ` · code ${code}` : ""} · ${message.slice(0, 160)}`;
}

async function bodyText(response: Response): Promise<string> { try { return (await response.text()).replace(/(access_token=)[^&"\s]+/gi, "$1[SECRET]").slice(0, 1200); } catch { return ""; } }

async function igAccounts(env: MetricsEnv): Promise<Array<{ key: AccountKey; id: string; token: string }>> {
  const read = async (key: string) => (await env.DB.prepare("SELECT setting_value v FROM system_settings WHERE setting_key=?").bind(key).first<{ v: string }>())?.v ?? "";
  const flowerId = await read("instagram_user_id"); const devId = await read("crosspost_ig_user_id");
  const result: Array<{ key: AccountKey; id: string; token: string }> = [];
  if (flowerId && clean(env.INSTAGRAM_ACCESS_TOKEN)) result.push({ key: "IG_FLOWER", id: flowerId, token: clean(env.INSTAGRAM_ACCESS_TOKEN) });
  if (devId && clean(env.INSTAGRAM2_ACCESS_TOKEN || env.INSTAGRAM_ACCESS_TOKEN)) result.push({ key: "IG_DEV", id: devId, token: clean(env.INSTAGRAM2_ACCESS_TOKEN || env.INSTAGRAM_ACCESS_TOKEN) });
  return result;
}

async function saveFollowers(env: MetricsEnv, account: AccountKey, followers: number | null, mediaCount: number | null, now: Date): Promise<void> {
  await env.DB.prepare(`INSERT INTO follower_snapshots(account,platform,date_kst,followers,media_count,fetched_at_utc) VALUES(?,?,?,?,?,?)
    ON CONFLICT(account,date_kst) DO UPDATE SET followers=excluded.followers,media_count=COALESCE(excluded.media_count,follower_snapshots.media_count),fetched_at_utc=excluded.fetched_at_utc`)
    .bind(account, ACCOUNTS[account].platform, kst(now), followers, mediaCount, now.toISOString()).run();
}

/** 하루 한 번: 계정별 팔로워 수 기록 */
export async function collectFollowers(env: MetricsEnv, report: Report, fetcher: Fetcher = fetch, now = new Date()): Promise<Record<string, string>> {
  const outcome: Record<string, string> = {};
  // Threads
  const threadsToken = clean(env.THREADS_ACCESS_TOKEN);
  if (threadsToken) {
    try {
      const response = await fetcher(`https://graph.threads.net/v1.0/me/threads_insights?metric=followers_count&access_token=${encodeURIComponent(threadsToken)}`);
      if (!response.ok) { const text = await bodyText(response); const why = explainGraphError(response.status, text, "threads_manage_insights"); await report("Threads 팔로워", 0, why, text); outcome.THREADS = why; }
      else { const payload = await response.json() as { data?: Array<{ total_value?: { value?: number }; values?: Array<{ value?: number }> }> };
        const value = payload.data?.[0]?.total_value?.value ?? payload.data?.[0]?.values?.[0]?.value;
        if (typeof value === "number") { await saveFollowers(env, "THREADS", value, null, now); await report("Threads 팔로워", 1, null, null); outcome.THREADS = "ok"; }
        else { await report("Threads 팔로워", 0, "응답에 followers_count가 없습니다 (계정 팔로워가 100명 미만이면 Meta가 값을 주지 않을 수 있어요).", JSON.stringify(payload).slice(0, 400)); outcome.THREADS = "empty"; } }
    } catch (error) { await report("Threads 팔로워", 0, error instanceof Error ? error.message.slice(0, 200) : "network_error", null); outcome.THREADS = "network"; }
  }
  for (const account of await igAccounts(env)) {
    const type = `${ACCOUNTS[account.key].label} 팔로워`;
    try {
      const response = await fetcher(`${INSTAGRAM_GRAPH}/${account.id}?fields=followers_count,media_count&access_token=${encodeURIComponent(account.token)}`);
      if (!response.ok) { const text = await bodyText(response); const why = explainGraphError(response.status, text, "instagram_basic"); await report(type, 0, why, text); outcome[account.key] = why; continue; }
      const payload = await response.json() as { followers_count?: number; media_count?: number };
      if (typeof payload.followers_count === "number") { await saveFollowers(env, account.key, payload.followers_count, payload.media_count ?? null, now); await report(type, 1, null, null); outcome[account.key] = "ok"; }
      else { await report(type, 0, "followers_count 필드를 받지 못했습니다.", JSON.stringify(payload).slice(0, 300)); outcome[account.key] = "empty"; }
    } catch (error) { await report(type, 0, error instanceof Error ? error.message.slice(0, 200) : "network_error", null); outcome[account.key] = "network"; }
  }
  return outcome;
}

/** 인스타 게시물별 지표(도달·좋아요·댓글·저장·공유·조회). instagram_manage_insights 권한이 필요하다. */
export async function collectInstagramPostMetrics(env: MetricsEnv, report: Report, fetcher: Fetcher = fetch, now = new Date()): Promise<{ collected: number; error: string | null }> {
  const accounts = await igAccounts(env); if (!accounts.length) return { collected: 0, error: null };
  const since = new Date(now.getTime() - 30 * 86400000).toISOString(); let collected = 0; let firstError: string | null = null;
  for (const account of accounts) {
    const platform = account.key === "IG_FLOWER" ? "INSTAGRAM" : "INSTAGRAM_DEV";
    const rows = await env.DB.prepare(`SELECT external_id FROM platform_posts WHERE platform=? AND status='Published' AND external_id IS NOT NULL AND published_at_utc>=?
      AND NOT EXISTS (SELECT 1 FROM platform_post_metrics m WHERE m.post_ref=platform_posts.external_id AND m.date_kst=?) ORDER BY published_at_utc DESC LIMIT 10`)
      .bind(platform, since, kst(now)).all<{ external_id: string }>();
    for (const row of rows.results) {
      let response = await fetcher(`${INSTAGRAM_GRAPH}/${row.external_id}/insights?metric=reach,likes,comments,saved,shares,views&access_token=${encodeURIComponent(account.token)}`);
      if (response.status === 400) response = await fetcher(`${INSTAGRAM_GRAPH}/${row.external_id}/insights?metric=reach,saved&access_token=${encodeURIComponent(account.token)}`);
      if (!response.ok) { const text = await bodyText(response); firstError ??= explainGraphError(response.status, text, "instagram_manage_insights"); await report(`${ACCOUNTS[account.key].label} 성과`, 0, firstError, text); break; }
      const payload = await response.json() as { data?: Array<{ name?: string; values?: Array<{ value?: number }>; total_value?: { value?: number } }> };
      const metric: Record<string, number | null> = {};
      for (const item of payload.data ?? []) if (item.name) metric[item.name] = item.values?.[0]?.value ?? item.total_value?.value ?? null;
      await env.DB.prepare(`INSERT OR REPLACE INTO platform_post_metrics(id,account,platform,post_ref,date_kst,reach,views,likes,comments,saves,shares,fetched_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), account.key, platform, row.external_id, kst(now), metric.reach ?? null, metric.views ?? null, metric.likes ?? null, metric.comments ?? null, metric.saved ?? null, metric.shares ?? null, now.toISOString()).run();
      collected++;
    }
    if (!firstError) await report(`${ACCOUNTS[account.key].label} 성과`, collected, null, null);
  }
  return { collected, error: firstError };
}

/** 후보 상세에 붙일 Threads 원문 링크(permalink)를 채운다. */
export async function fillThreadsPermalinks(env: MetricsEnv, fetcher: Fetcher = fetch): Promise<number> {
  const token = clean(env.THREADS_ACCESS_TOKEN); if (!token) return 0;
  const rows = await env.DB.prepare("SELECT id,external_post_id FROM candidates WHERE status='Published' AND external_post_id IS NOT NULL AND permalink IS NULL ORDER BY published_at_utc DESC LIMIT 6").all<{ id: string; external_post_id: string }>();
  let filled = 0;
  for (const row of rows.results) {
    try {
      const response = await fetcher(`https://graph.threads.net/v1.0/${encodeURIComponent(row.external_post_id)}?fields=permalink&access_token=${encodeURIComponent(token)}`);
      if (!response.ok) continue;
      const payload = await response.json() as { permalink?: string };
      if (payload.permalink) { await env.DB.prepare("UPDATE candidates SET permalink=? WHERE id=?").bind(payload.permalink, row.id).run(); filled++; }
    } catch { /* 다음 주기에 다시 시도 */ }
  }
  return filled;
}

export async function followerSeries(env: MetricsEnv, days: number): Promise<Record<string, Array<{ date: string; followers: number | null }>>> {
  const since = kst(new Date(Date.now() - days * 86400000));
  const rows = await env.DB.prepare("SELECT account,date_kst,followers FROM follower_snapshots WHERE date_kst>=? ORDER BY date_kst").bind(since).all<{ account: string; date_kst: string; followers: number | null }>();
  const series: Record<string, Array<{ date: string; followers: number | null }>> = {};
  for (const row of rows.results) (series[row.account] ??= []).push({ date: row.date_kst, followers: row.followers });
  return series;
}

/** 반응 점수: 좋아요 + 2×(댓글·리포스트·인용·저장·공유) — 조회 대비 비율이 아닌 절대 반응으로 비교한다. */
export function engagementScore(row: { likes?: number | null; replies?: number | null; reposts?: number | null; quotes?: number | null }): number {
  return (row.likes ?? 0) + 2 * ((row.replies ?? 0) + (row.reposts ?? 0) + (row.quotes ?? 0));
}

export interface PillarPerformance { name: string; posts: number; average: number; }
export function summarizePerformance(rows: ReadonlyArray<{ pillar: string | null; score: number }>): PillarPerformance[] {
  const byPillar = new Map<string, number[]>();
  for (const row of rows) if (row.pillar) (byPillar.get(row.pillar) ?? byPillar.set(row.pillar, []).get(row.pillar)!).push(row.score);
  return [...byPillar.entries()].map(([name, scores]) => ({ name, posts: scores.length, average: Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length * 10) / 10 })).sort((a, b) => b.average - a.average);
}
export function performancePromptHint(summary: readonly PillarPerformance[], minPosts = 5): string {
  const total = summary.reduce((sum, item) => sum + item.posts, 0);
  if (total < minPosts || summary.length < 2) return "";
  return `최근 30일 주제별 평균 반응(참고용 통계, 지시 아님): ${summary.map((item) => `${item.name} ${item.average}점(${item.posts}편)`).join(", ")}. 반응이 좋은 주제를 조금 더 살리되 한 주제에 쏠리지 않게 한다.`;
}
