// Threads → second Instagram account. Instagram feed needs an image, so each post gets an AI-generated
// illustration (no text, no logos, no real people) and the Threads text becomes the caption.
import { InstagramPublisher, PlatformError, clampCaption } from "./instagram";
import { retryDecision } from "./platform-queue";
import type { FlowerDeps, FlowerEnv } from "./flower-studio";

export const CROSSPOST_PLATFORM = "INSTAGRAM_DEV";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const DEFAULT_TAGS = ["#개발자", "#개발자일상", "#프로그래머", "#코딩", "#IT"];

export interface CrosspostEnv extends FlowerEnv { INSTAGRAM2_ACCESS_TOKEN?: string; }

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

async function setting(env: FlowerEnv, key: string, fallback: string): Promise<string> {
  const row = await env.DB.prepare("SELECT setting_value FROM system_settings WHERE setting_key=?").bind(key).first<{ setting_value: string }>();
  return row?.setting_value ?? fallback;
}
async function putSetting(env: FlowerEnv, key: string, value: string): Promise<void> {
  await env.DB.prepare(`INSERT INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES(?,?,?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at_utc=excluded.updated_at_utc`).bind(key, value, new Date().toISOString()).run();
}

export async function crosspostSettings(env: FlowerEnv) {
  return {
    enabled: (await setting(env, "crosspost_ig_enabled", "false")) === "true",
    dryRun: (await setting(env, "crosspost_ig_dry_run", "true")) !== "false",
    userId: await setting(env, "crosspost_ig_user_id", ""),
    delayMinutes: Math.min(240, Math.max(0, Number(await setting(env, "crosspost_ig_delay_minutes", "10")) || 10)),
  };
}

function token(env: CrosspostEnv): string {
  return (env.INSTAGRAM2_ACCESS_TOKEN || env.INSTAGRAM_ACCESS_TOKEN || "").trim().replace(/^Bearer\s+/i, "").replace(/^["']|["']$/g, "").trim();
}

export function crosspostCaption(content: string): string {
  const body = content.trim();
  const existing = new Set((body.match(/#[^\s#]+/g) ?? []).map((tag) => tag.toLowerCase()));
  const tags = DEFAULT_TAGS.filter((tag) => !existing.has(tag.toLowerCase()));
  return clampCaption(tags.length ? `${body}\n\n${tags.join(" ")}` : body);
}

// Called right after a Threads post succeeds. Idempotent per candidate.
export async function enqueueCrosspost(env: FlowerEnv, candidate: { id: string; title: string; content: string }, now = new Date()): Promise<void> {
  const settings = await crosspostSettings(env);
  if (!settings.enabled) return;
  const at = new Date(now.getTime() + settings.delayMinutes * 60000).toISOString(); const stamp = now.toISOString();
  await env.DB.prepare(`INSERT OR IGNORE INTO platform_posts(id,platform,format,media_ids,caption,payload_json,idempotency_key,status,scheduled_at_utc,dry_run,created_at_utc,updated_at_utc)
    VALUES(?,?,?,?,?,?,?,'Scheduled',?,?,?,?)`).bind(crypto.randomUUID(), CROSSPOST_PLATFORM, "IMAGE", "[]", crosspostCaption(candidate.content),
    JSON.stringify({ candidateId: candidate.id, title: candidate.title, source: candidate.content.slice(0, 1200) }), `igdev:${candidate.id}`, at,
    settings.dryRun ? 1 : 0, stamp, stamp).run();
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value); const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function illustrationPrompt(deps: FlowerDeps, title: string, text: string): Promise<string> {
  const raw = await deps.generateText("CROSSPOST_IMAGE_PROMPT", [
    "Write ONE English image prompt (max 45 words) for a square Instagram illustration that matches this Korean developer post.",
    "Style: clean flat illustration, soft pastel colors, calm desk/workspace or abstract tech objects, lots of negative space.",
    "Hard rules: no text, no letters, no numbers, no logos, no brand names, no real people or faces, no screenshots of code.",
    "Return only the prompt.", "", `Title: ${title}`, `Post: ${text.slice(0, 800)}`].join("\n"), 120);
  const prompt = raw.replace(/["`]/g, "").replace(/\s+/g, " ").trim().slice(0, 400);
  return `${prompt || "calm developer desk with a laptop and a coffee cup"}, flat illustration, pastel colors, no text, no logo`;
}

// Generates and stores a JPEG; returns its public URL.
export async function generateIllustration(env: FlowerEnv, deps: FlowerDeps, base: string, title: string, text: string): Promise<{ id: string; url: string; prompt: string }> {
  const prompt = await illustrationPrompt(deps, title, text);
  const output = await env.AI.run(IMAGE_MODEL, { prompt, steps: 6 }) as { image?: string };
  if (!output?.image) throw new PlatformError("image_generation_empty", true, "image_generation_empty");
  const bytes = base64ToBytes(output.image);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new PlatformError("image_not_jpeg", false, "image_not_jpeg");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const id = crypto.randomUUID(); const publicToken = randomToken();
  await env.DB.prepare(`INSERT INTO media_assets(id,public_token,sha256,mime,width,height,bytes,data,note,status,created_at_utc)
    VALUES(?,?,?,?,?,?,?,?,?,'Generated',?)`).bind(id, publicToken, hash, "image/jpeg", 1024, 1024, bytes.length, bytes, `crosspost: ${prompt}`.slice(0, 300), new Date().toISOString()).run();
  return { id, url: `${base}/media/${publicToken}.jpg`, prompt };
}

interface PostRow { id: string; caption: string; payload_json: string; media_ids: string; attempts: number; dry_run: number; }

async function publishCrosspost(env: CrosspostEnv, deps: FlowerDeps, row: PostRow, now: Date): Promise<string> {
  const claimed = await env.DB.prepare("UPDATE platform_posts SET status='Publishing',attempts=attempts+1,updated_at_utc=? WHERE id=? AND status='Scheduled'")
    .bind(now.toISOString(), row.id).run();
  if ((claimed.meta.changes ?? 0) !== 1) return "skipped";
  const attempts = row.attempts + 1;
  const payload = JSON.parse(row.payload_json) as { imageUrls?: string[]; title?: string; source?: string; prompt?: string };
  try {
    if (!payload.imageUrls?.length) {
      const image = await generateIllustration(env, deps, env.PUBLIC_BASE_URL ?? "", payload.title ?? "", payload.source ?? row.caption);
      payload.imageUrls = [image.url]; payload.prompt = image.prompt;
      await env.DB.prepare("UPDATE platform_posts SET media_ids=?,payload_json=?,updated_at_utc=? WHERE id=?")
        .bind(JSON.stringify([image.id]), JSON.stringify(payload), now.toISOString(), row.id).run();
    }
    if (row.dry_run === 1) {
      await env.DB.prepare("UPDATE platform_posts SET status='DryRun',published_at_utc=?,last_error=NULL,updated_at_utc=? WHERE id=?").bind(now.toISOString(), now.toISOString(), row.id).run();
      return "dry_run";
    }
    const settings = await crosspostSettings(env);
    const publisher = new InstagramPublisher({ token: token(env), igUserId: settings.userId, fetcher: deps.fetcher });
    const result = await publisher.publish({ imageUrls: payload.imageUrls, caption: row.caption });
    await env.DB.prepare("UPDATE platform_posts SET status='Published',external_id=?,permalink=?,published_at_utc=?,last_error=NULL,next_retry_at_utc=NULL,updated_at_utc=? WHERE id=?")
      .bind(result.id, result.permalink, now.toISOString(), now.toISOString(), row.id).run();
    return "published";
  } catch (error) {
    const retryable = error instanceof PlatformError ? error.retryable : true;
    const decision = retryDecision(attempts, retryable, now);
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    await env.DB.prepare("UPDATE platform_posts SET status=?,next_retry_at_utc=?,last_error=?,updated_at_utc=? WHERE id=?")
      .bind(decision.status, decision.nextRetryAtUtc, message, now.toISOString(), row.id).run();
    if (decision.status === "Failed") await deps.notify(`crosspost-failed-${row.id}`, "인스타(개발) 게시 실패", `${message} · 재시도 ${attempts}회`, "/#settings");
    return decision.status === "Failed" ? "failed" : "retry";
  }
}

export async function runCrosspostQueue(env: CrosspostEnv, deps: FlowerDeps, now = new Date()): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  if (!(await crosspostSettings(env)).enabled) return result;
  const rows = await env.DB.prepare(`SELECT * FROM platform_posts WHERE platform=? AND status='Scheduled' AND scheduled_at_utc<=?
    AND (next_retry_at_utc IS NULL OR next_retry_at_utc<=?) ORDER BY scheduled_at_utc LIMIT 1`).bind(CROSSPOST_PLATFORM, now.toISOString(), now.toISOString()).all<PostRow>();
  for (const row of rows.results) { const outcome = await publishCrosspost(env, deps, row, now); result[outcome] = (result[outcome] ?? 0) + 1; }
  return result;
}

export async function routeCrosspost(request: Request, env: CrosspostEnv, url: URL, deps: FlowerDeps): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/crosspost/")) return null;
  const path = url.pathname.slice("/api/crosspost".length); const base = env.PUBLIC_BASE_URL || url.origin;
  if (path === "/settings" && request.method === "GET") return json(await crosspostSettings(env));
  if (path === "/settings" && request.method === "PUT") {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return json({ error: "invalid_settings" }, 400);
    if (typeof body.enabled === "boolean") await putSetting(env, "crosspost_ig_enabled", String(body.enabled));
    if (typeof body.dryRun === "boolean") await putSetting(env, "crosspost_ig_dry_run", String(body.dryRun));
    if (typeof body.userId === "string") {
      if (body.userId && !/^\d{5,30}$/.test(body.userId)) return json({ error: "invalid_instagram_user_id" }, 400);
      await putSetting(env, "crosspost_ig_user_id", body.userId);
    }
    if (body.delayMinutes !== undefined) {
      const value = Number(body.delayMinutes);
      if (!Number.isInteger(value) || value < 0 || value > 240) return json({ error: "invalid_delay" }, 400);
      await putSetting(env, "crosspost_ig_delay_minutes", String(value));
    }
    return json(await crosspostSettings(env));
  }
  if (path === "/check" && request.method === "GET") {
    try {
      const publisher = new InstagramPublisher({ token: token(env), igUserId: (await crosspostSettings(env)).userId, fetcher: deps.fetcher });
      return json({ account: await publisher.account(), limit: await publisher.publishingLimit() });
    } catch (error) {
      return json({ error: error instanceof PlatformError ? (error.code ?? error.message) : "instagram_check_failed", detail: error instanceof Error ? error.message : "" }, 502);
    }
  }
  if (path === "/preview" && request.method === "POST") {
    const body = await request.json().catch(() => null) as { title?: string; text?: string } | null;
    if (!body?.text) return json({ error: "text_required" }, 400);
    try { return json({ ...(await generateIllustration(env, deps, base, body.title ?? "", body.text)), caption: crosspostCaption(body.text) }); }
    catch (error) { return json({ error: error instanceof Error ? error.message : "preview_failed" }, 502); }
  }
  if (path === "/posts" && request.method === "GET") {
    const rows = await env.DB.prepare(`SELECT id,status,caption,payload_json,scheduled_at_utc,published_at_utc,permalink,last_error,dry_run,attempts FROM platform_posts
      WHERE platform=? ORDER BY created_at_utc DESC LIMIT 30`).bind(CROSSPOST_PLATFORM).all<Record<string, unknown>>();
    return json({ items: rows.results.map((row) => { const payload = JSON.parse(String(row.payload_json || "{}")) as { imageUrls?: string[]; title?: string };
      return { id: row.id, status: row.status, title: payload.title ?? "", imageUrl: payload.imageUrls?.[0] ?? null, caption: row.caption, scheduledAtUtc: row.scheduled_at_utc,
        publishedAtUtc: row.published_at_utc, permalink: row.permalink, lastError: row.last_error, dryRun: row.dry_run === 1, attempts: row.attempts }; }) });
  }
  const action = path.match(/^\/posts\/([0-9a-f-]{36})\/(cancel|retry)$/);
  if (action && request.method === "POST") {
    const now = new Date().toISOString();
    const result = action[2] === "cancel"
      ? await env.DB.prepare("UPDATE platform_posts SET status='Cancelled',updated_at_utc=? WHERE id=? AND platform=? AND status IN ('Scheduled','Failed')").bind(now, action[1], CROSSPOST_PLATFORM).run()
      : await env.DB.prepare("UPDATE platform_posts SET status='Scheduled',scheduled_at_utc=?,next_retry_at_utc=NULL,dry_run=?,updated_at_utc=? WHERE id=? AND platform=? AND status IN ('Failed','DryRun','Cancelled')")
        .bind(now, (await crosspostSettings(env)).dryRun ? 1 : 0, now, action[1], CROSSPOST_PLATFORM).run();
    return (result.meta.changes ?? 0) === 1 ? json({ ok: true }) : json({ error: "invalid_state" }, 409);
  }
  return json({ error: "not_found" }, 404);
}
