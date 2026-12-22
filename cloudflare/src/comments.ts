// 우리 게시물에 달린 댓글 감지(Threads 답글·인스타 댓글) → 알림 + 답글 초안(승인 후에만 전송).
// API로 불가능한 것: 댓글 좋아요, 팔로우, 남의 글에 대한 자동 댓글. 브라우저 자동화로 우회하지 않는다.
import { INSTAGRAM_GRAPH } from "./instagram";
import { explainGraphError, isAccountWideError, parseGraphError, type MetricsEnv } from "./metrics";

type Fetcher = typeof fetch;
export interface CommentHooks {
  report(type: string, count: number, error: string | null, detail: string | null, opts?: { state?: string; meta?: Record<string, unknown> }): Promise<void>;
  notify(key: string, title: string, body: string, severity: string, type: string): Promise<void>;
  draft(commentText: string, postTitle: string): Promise<string | null>;
}
export const MAX_DRAFTS_PER_RUN = 3;
export const COMMENT_LOOKBACK_DAYS = 14;
const NOTIFY_ONLY_PATTERN = /구매|구입|가격|얼마|판매|결제|협업|제휴|협찬|광고|문의|견적|의뢰|디엠|dm|메일|연락|collab|business|partnership|price|buy|sponsor/i;

export function classifyComment(text: string): "NOTIFY_ONLY" | "GENERAL" {
  return NOTIFY_ONLY_PATTERN.test(text) ? "NOTIFY_ONLY" : "GENERAL";
}
const clean = (token: string | undefined) => (token ?? "").trim().replace(/^Bearer\s+/i, "").replace(/^["']|["']$/g, "").trim();
async function bodyText(response: Response): Promise<string> { try { return (await response.text()).replace(/(access_token=)[^&"\s]+/gi, "$1[SECRET]").slice(0, 1000); } catch { return ""; } }
async function setting(env: MetricsEnv, key: string): Promise<string> {
  return (await env.DB.prepare("SELECT setting_value v FROM system_settings WHERE setting_key=?").bind(key).first<{ v: string }>())?.v ?? "";
}

interface Target { platform: "THREADS" | "INSTAGRAM"; account: string; postRef: string; title: string; token: string; ownName: string; label: string }
interface RawComment { id?: string; text?: string; username?: string; timestamp?: string }

async function targets(env: MetricsEnv, fetcher: Fetcher): Promise<Target[]> {
  const since = new Date(Date.now() - COMMENT_LOOKBACK_DAYS * 86400000).toISOString(); const out: Target[] = [];
  const threadsToken = clean(env.THREADS_ACCESS_TOKEN);
  if (threadsToken) {
    let own = ""; try { const me = await fetcher(`https://graph.threads.net/v1.0/me?fields=username&access_token=${encodeURIComponent(threadsToken)}`); if (me.ok) own = ((await me.json()) as { username?: string }).username ?? ""; } catch { /* 본인 판별 실패 시 생략 */ }
    const rows = await env.DB.prepare("SELECT external_post_id ref,COALESCE(title,topic) title FROM candidates WHERE status='Published' AND external_post_id IS NOT NULL AND published_at_utc>=? ORDER BY published_at_utc DESC LIMIT 15").bind(since).all<{ ref: string; title: string | null }>();
    for (const row of rows.results) out.push({ platform: "THREADS", account: "THREADS", postRef: row.ref, title: row.title ?? "", token: threadsToken, ownName: own, label: "Threads" });
  }
  for (const [account, idKey, platform, tokenValue, label] of [
    ["IG_FLOWER", "instagram_user_id", "INSTAGRAM", clean(env.INSTAGRAM_ACCESS_TOKEN), "인스타 · 오늘의 꽃"],
    ["IG_DEV", "crosspost_ig_user_id", "INSTAGRAM_DEV", clean(env.INSTAGRAM2_ACCESS_TOKEN || env.INSTAGRAM_ACCESS_TOKEN), "인스타 · 개발"],
  ] as const) {
    const userId = await setting(env, idKey); if (!userId || !tokenValue) continue;
    let own = ""; try { const me = await fetcher(`${INSTAGRAM_GRAPH}/${userId}?fields=username&access_token=${encodeURIComponent(tokenValue)}`); if (me.ok) own = ((await me.json()) as { username?: string }).username ?? ""; } catch { /* 생략 */ }
    const rows = await env.DB.prepare("SELECT external_id ref,substr(caption,1,40) title FROM platform_posts WHERE platform=? AND status='Published' AND external_id IS NOT NULL AND published_at_utc>=? ORDER BY published_at_utc DESC LIMIT 8").bind(platform, since).all<{ ref: string; title: string | null }>();
    for (const row of rows.results) out.push({ platform: "INSTAGRAM", account, postRef: row.ref, title: row.title ?? "", token: tokenValue, ownName: own, label });
  }
  return out;
}

export async function collectComments(env: MetricsEnv, hooks: CommentHooks, fetcher: Fetcher = fetch): Promise<{ newComments: number; drafted: number; errors: Record<string, string> }> {
  const now = new Date().toISOString(); const errors: Record<string, string> = {}; const counts: Record<string, number> = {}; const skippedBy: Record<string, string[]> = {}; let newComments = 0; let drafted = 0; const inquiries: string[] = []; const generals: string[] = [];
  for (const target of await targets(env, fetcher)) {
    if (errors[target.label]) continue; // 같은 계정 권한 오류는 한 번만
    const url = target.platform === "THREADS"
      ? `https://graph.threads.net/v1.0/${encodeURIComponent(target.postRef)}/replies?fields=id,text,username,timestamp&limit=25&access_token=${encodeURIComponent(target.token)}`
      : `${INSTAGRAM_GRAPH}/${encodeURIComponent(target.postRef)}/comments?fields=id,text,username,timestamp&limit=25&access_token=${encodeURIComponent(target.token)}`;
    let response: Response; try { response = await fetcher(url); } catch { errors[target.label] = "네트워크 오류"; continue; }
    counts[target.label] ??= 0;
    if (!response.ok) {
      const text = await bodyText(response); const err = parseGraphError(text);
      if (!isAccountWideError(err, response.status)) { // 삭제됐거나 다른 계정 소유인 게시물 하나 때문에 전체를 오류로 만들지 않는다
        (skippedBy[target.label] ??= []).push(`${target.postRef.slice(-6)}: HTTP ${response.status} code ${err.code ?? "?"}${err.subcode ? `/${err.subcode}` : ""} ${err.message.slice(0, 90)}`); continue;
      }
      errors[target.label] = explainGraphError(response.status, text, target.platform === "THREADS" ? "threads_read_replies" : "instagram_manage_comments"); await hooks.report(`댓글 감지 · ${target.label}`, 0, errors[target.label]!, text); continue;
    }
    const payload = await response.json() as { data?: RawComment[] };
    for (const item of payload.data ?? []) {
      if (!item.id || !item.text || (target.ownName && item.username === target.ownName)) continue;
      const id = `${target.platform}:${item.id}`; const category = classifyComment(item.text);
      const inserted = await env.DB.prepare(`INSERT OR IGNORE INTO comments(id,platform,account,post_ref,post_title,author,text,created_at_utc,detected_at_utc,category,status) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, target.platform, target.account, target.postRef, target.title, item.username ?? null, item.text.slice(0, 1000), item.timestamp ?? null, now, category, category === "NOTIFY_ONLY" ? "NotifyOnly" : "New").run();
      if (!inserted.meta.changes) continue;
      newComments++; counts[target.label]!++;
      (category === "NOTIFY_ONLY" ? inquiries : generals).push(`${target.label} · @${item.username ?? "?"}: ${item.text.slice(0, 60)}`);
    }
  }
  for (const [label, count] of Object.entries(counts)) if (!errors[label]) {
    const skipped = skippedBy[label] ?? [];
    await hooks.report(`댓글 감지 · ${label}`, count, null, null, skipped.length ? { state: "Partial", meta: { note: `읽을 수 없는 게시물 ${skipped.length}건 건너뜀 (${skipped.slice(0, 3).join(" | ")})` } } : { meta: {} });
  }
  const pending = await env.DB.prepare("SELECT id,text,post_title FROM comments WHERE status='New' AND category='GENERAL' ORDER BY detected_at_utc LIMIT ?").bind(MAX_DRAFTS_PER_RUN).all<{ id: string; text: string; post_title: string | null }>();
  for (const row of pending.results) {
    try { const reply = await hooks.draft(row.text, row.post_title ?? ""); if (reply) { await env.DB.prepare("UPDATE comments SET draft_reply=?,status='DraftReady' WHERE id=?").bind(reply.slice(0, 500), row.id).run(); drafted++; } } catch { break; }
  }
  if (inquiries.length) await hooks.notify(`comment-inquiry:${now.slice(0, 13)}`, `문의·구매·협업 댓글 ${inquiries.length}건`, `직접 확인이 필요해요. ${inquiries[0]}`, "high", "COMMENT_INQUIRY");
  if (generals.length) await hooks.notify(`comment-new:${now.slice(0, 13)}`, `새 댓글 ${generals.length}건`, generals[0]!, "info", "COMMENT_NEW");
  return { newComments, drafted, errors };
}

export async function sendCommentReply(env: MetricsEnv, id: string, text: string, fetcher: Fetcher = fetch): Promise<{ ok: boolean; error?: string; replyId?: string }> {
  const row = await env.DB.prepare("SELECT platform,account,id,status FROM comments WHERE id=?").bind(id).first<{ platform: string; account: string; id: string; status: string }>();
  if (!row) return { ok: false, error: "not_found" };
  if (row.status === "Replied") return { ok: false, error: "already_replied" };
  const commentId = row.id.slice(row.id.indexOf(":") + 1); let response: Response; let needed: string;
  if (row.platform === "THREADS") {
    const token = clean(env.THREADS_ACCESS_TOKEN); needed = "threads_manage_replies"; if (!token) return { ok: false, error: "Threads 토큰이 없습니다." };
    const container = await fetcher(`https://graph.threads.net/v1.0/me/threads?media_type=TEXT&reply_to_id=${encodeURIComponent(commentId)}&text=${encodeURIComponent(text)}&access_token=${encodeURIComponent(token)}`, { method: "POST" });
    if (!container.ok) return fail(env, id, explainGraphError(container.status, await bodyText(container), needed));
    const created = await container.json() as { id?: string }; if (!created.id) return fail(env, id, "답글 컨테이너를 만들지 못했습니다.");
    response = await fetcher(`https://graph.threads.net/v1.0/me/threads_publish?creation_id=${encodeURIComponent(created.id)}&access_token=${encodeURIComponent(token)}`, { method: "POST" });
  } else {
    const token = clean(env.INSTAGRAM_ACCESS_TOKEN && row.account === "IG_FLOWER" ? env.INSTAGRAM_ACCESS_TOKEN : env.INSTAGRAM2_ACCESS_TOKEN || env.INSTAGRAM_ACCESS_TOKEN); needed = "instagram_manage_comments";
    if (!token) return { ok: false, error: "인스타 토큰이 없습니다." };
    response = await fetcher(`${INSTAGRAM_GRAPH}/${encodeURIComponent(commentId)}/replies?message=${encodeURIComponent(text)}&access_token=${encodeURIComponent(token)}`, { method: "POST" });
  }
  if (!response.ok) return fail(env, id, explainGraphError(response.status, await bodyText(response), needed));
  const result = await response.json() as { id?: string };
  await env.DB.prepare("UPDATE comments SET status='Replied',reply_external_id=?,replied_at_utc=?,draft_reply=?,last_error=NULL WHERE id=?").bind(result.id ?? null, new Date().toISOString(), text, id).run();
  return { ok: true, replyId: result.id };
}
async function fail(env: MetricsEnv, id: string, error: string): Promise<{ ok: false; error: string }> {
  await env.DB.prepare("UPDATE comments SET last_error=? WHERE id=?").bind(error.slice(0, 300), id).run();
  return { ok: false, error };
}
