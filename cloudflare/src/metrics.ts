// 일 단위 팔로워 추이와 게시물별 성과 수집. 권한이 막히면 정확한 이유를 상태 화면에 남긴다.
import { INSTAGRAM_GRAPH } from "./instagram";

export interface MetricsEnv {
  DB: D1Database; THREADS_ACCESS_TOKEN?: string; INSTAGRAM_ACCESS_TOKEN?: string; INSTAGRAM2_ACCESS_TOKEN?: string;
}
export interface ReportOpts { state?: string; meta?: Record<string, unknown> }
type Report = (sourceType: string, count: number, error: string | null, detail: string | null, opts?: ReportOpts) => Promise<void>;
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

export interface GraphErr { code?: number; subcode?: number; type?: string; message: string }
/** Meta 오류 원문에서 code/subcode/message만 뽑는다(토큰은 포함되지 않는다). */
export function parseGraphError(body: string): GraphErr {
  try { const e = (JSON.parse(body) as { error?: { code?: number; error_subcode?: number; type?: string; message?: string } }).error;
    return { code: e?.code, subcode: e?.error_subcode, type: e?.type, message: (e?.message ?? body).slice(0, 200) }; } catch { return { message: body.slice(0, 200) }; }
}
/** 계정 전체가 막힌 오류(권한·토큰)인지, 특정 게시물만 못 읽는 오류인지 구분한다. */
export function isAccountWideError(err: GraphErr, status: number): boolean {
  return err.code === 190 || err.code === 10 || err.code === 200 || err.code === 3 || status === 401 || /permission|scope|not authorized/i.test(err.message) && err.code !== 100;
}
const errLine = (err: GraphErr, status: number) => `HTTP ${status} code ${err.code ?? "?"}${err.subcode ? `/${err.subcode}` : ""}: ${err.message}`;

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
const IG_MEDIA_METRICS = ["reach", "likes", "comments", "saved", "shares", "views"] as const;
async function mediaInsights(fetcher: Fetcher, mediaId: string, token: string, metrics: readonly string[]): Promise<{ ok: boolean; status: number; err?: GraphErr; data?: Array<{ name?: string; values?: Array<{ value?: number }>; total_value?: { value?: number } }> }> {
  const response = await fetcher(`${INSTAGRAM_GRAPH}/${encodeURIComponent(mediaId)}/insights?metric=${metrics.join(",")}&access_token=${encodeURIComponent(token)}`);
  if (!response.ok) return { ok: false, status: response.status, err: parseGraphError(await bodyText(response)) };
  return { ok: true, status: response.status, data: ((await response.json()) as { data?: never[] }).data };
}

export async function collectInstagramPostMetrics(env: MetricsEnv, report: Report, fetcher: Fetcher = fetch, now = new Date()): Promise<{ collected: number; error: string | null; partial: Record<string, string[]> }> {
  const accounts = await igAccounts(env); const partial: Record<string, string[]> = {};
  if (!accounts.length) return { collected: 0, error: null, partial };
  const since = new Date(now.getTime() - 30 * 86400000).toISOString(); let collected = 0; let firstError: string | null = null;
  for (const account of accounts) {
    const label = `${ACCOUNTS[account.key].label} 성과`; const platform = account.key === "IG_FLOWER" ? "INSTAGRAM" : "INSTAGRAM_DEV";
    const rows = await env.DB.prepare(`SELECT external_id FROM platform_posts WHERE platform=? AND status='Published' AND external_id IS NOT NULL AND published_at_utc>=?
      AND NOT EXISTS (SELECT 1 FROM platform_post_metrics m WHERE m.post_ref=platform_posts.external_id AND m.date_kst=?) ORDER BY published_at_utc DESC LIMIT 10`)
      .bind(platform, since, kst(now)).all<{ external_id: string }>();
    let metrics: string[] = [...IG_MEDIA_METRICS]; const unsupported: Record<string, string> = {}; const skipped: string[] = []; let accountCollected = 0; let blocked: string | null = null;
    for (const row of rows.results) {
      let result = await mediaInsights(fetcher, row.external_id, account.token, metrics);
      if (!result.ok && !isAccountWideError(result.err!, result.status) && metrics.length > 2) {
        // 지표 일부가 이 미디어 유형에서 지원되지 않을 수 있다: 하나씩 확인해 지원되는 지표만 남긴다.
        const supported: string[] = [];
        for (const metric of metrics) {
          const single = await mediaInsights(fetcher, row.external_id, account.token, [metric]);
          if (single.ok) supported.push(metric); else if (isAccountWideError(single.err!, single.status)) { result = single; break; } else unsupported[metric] = errLine(single.err!, single.status);
        }
        if (result.ok === false && isAccountWideError(result.err!, result.status)) { /* 아래에서 계정 단위 처리 */ }
        else if (supported.length) { metrics = supported; result = await mediaInsights(fetcher, row.external_id, account.token, metrics); }
      }
      if (!result.ok) {
        if (isAccountWideError(result.err!, result.status)) { blocked = explainGraphError(result.status, JSON.stringify({ error: { code: result.err!.code, message: result.err!.message } }), "instagram_manage_insights"); break; }
        skipped.push(`${row.external_id.slice(-6)}: ${errLine(result.err!, result.status)}`); continue;
      }
      const metric: Record<string, number | null> = {};
      for (const item of result.data ?? []) if (item.name) metric[item.name] = item.values?.[0]?.value ?? item.total_value?.value ?? null;
      await env.DB.prepare(`INSERT OR REPLACE INTO platform_post_metrics(id,account,platform,post_ref,date_kst,reach,views,likes,comments,saves,shares,fetched_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), account.key, platform, row.external_id, kst(now), metric.reach ?? null, metric.views ?? null, metric.likes ?? null, metric.comments ?? null, metric.saved ?? null, metric.shares ?? null, now.toISOString()).run();
      accountCollected++;
    }
    collected += accountCollected;
    const missing = Object.keys(unsupported); const notes = [...(missing.length ? [`빠진 지표: ${missing.join(", ")}`] : []), ...(skipped.length ? [`건너뛴 게시물 ${skipped.length}건`] : [])];
    const diag = { metricsRequested: IG_MEDIA_METRICS, metricsUsed: metrics, unsupported, skippedPosts: skipped.slice(0, 5), endpoint: "GET {ig-media-id}/insights" };
    if (blocked) { firstError ??= blocked; await report(label, accountCollected, blocked, JSON.stringify(diag)); continue; }
    if (notes.length) partial[label] = notes;
    await report(label, accountCollected, null, null, { state: notes.length ? "Partial" : undefined, meta: notes.length ? { note: notes.join(" · "), diag } : {} });
  }
  return { collected, error: firstError, partial };
}

/** 진단: 어떤 엔드포인트·지표가 되고 막히는지, 특정 오브젝트가 무엇인지(토큰 없이) 확인한다. */
export async function diagnoseInstagram(env: MetricsEnv, objectId: string | null, fetcher: Fetcher = fetch): Promise<unknown> {
  const out: Record<string, unknown> = {};
  for (const account of await igAccounts(env)) {
    const token = encodeURIComponent(account.token); const calls: Array<Record<string, unknown>> = [];
    const probe = async (name: string, url: string) => { const r = await fetcher(`${url}${url.includes("?") ? "&" : "?"}access_token=${token}`); calls.push({ name, ok: r.ok, status: r.status, ...(r.ok ? {} : { error: parseGraphError(await bodyText(r)) }) }); };
    await probe("계정 기본(followers_count)", `${INSTAGRAM_GRAPH}/${account.id}?fields=followers_count,media_count`);
    for (const metric of ["reach", "views", "profile_views", "accounts_engaged"]) await probe(`계정 인사이트 ${metric}`, `${INSTAGRAM_GRAPH}/${account.id}/insights?metric=${metric}&period=day&metric_type=total_value`);
    const posts = await env.DB.prepare("SELECT external_id,published_at_utc FROM platform_posts WHERE platform=? AND status='Published' AND external_id IS NOT NULL ORDER BY published_at_utc DESC LIMIT 2").bind(account.key === "IG_FLOWER" ? "INSTAGRAM" : "INSTAGRAM_DEV").all<{ external_id: string; published_at_utc: string }>();
    for (const post of posts.results) for (const metric of IG_MEDIA_METRICS) await probe(`미디어 ${post.external_id.slice(-6)} · ${metric}`, `${INSTAGRAM_GRAPH}/${post.external_id}/insights?metric=${metric}`);
    for (const post of posts.results.slice(0, 1)) await probe(`댓글 읽기 ${post.external_id.slice(-6)}`, `${INSTAGRAM_GRAPH}/${post.external_id}/comments?fields=id&limit=1`);
    if (objectId) await probe(`오브젝트 ${objectId}`, `${INSTAGRAM_GRAPH}/${objectId}?fields=id,media_type,media_product_type,timestamp,username,permalink`);
    out[account.key] = calls;
  }
  if (objectId) out.dbRow = await env.DB.prepare("SELECT platform,status,published_at_utc,substr(caption,1,40) caption FROM platform_posts WHERE external_id=?").bind(objectId).first();
  return out;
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
