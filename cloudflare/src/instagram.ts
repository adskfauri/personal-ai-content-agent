// Instagram Graph API publisher (Instagram API with Facebook / unified business login).
// Limits (re-check https://developers.facebook.com/docs/instagram-platform/content-publishing):
//  - API-published posts per account: rolling 24h cap (docs state 50 and 100 in different places);
//    always ask GET /{ig-user-id}/content_publishing_limit before publishing.
//  - Containers expire after 24h; 400 containers per rolling 24h -> create containers right before publishing.
//  - Carousel: 2..10 items, counts as one post. Caption max 2,200 chars, max 30 hashtags.

export const INSTAGRAM_GRAPH = "https://graph.facebook.com/v23.0";
export const INSTAGRAM_LOGIN_GRAPH = "https://graph.instagram.com/v23.0";
// Tokens from "Instagram API with Instagram Login" start with IG and must use graph.instagram.com.
export function graphHostFor(token: string): string { return token.startsWith("IG") ? INSTAGRAM_LOGIN_GRAPH : INSTAGRAM_GRAPH; }

// Finds the Instagram professional account id the token can publish to. Tries the shapes used by
// Instagram-login tokens, page-linked tokens and business (system user) tokens; returns diagnostics on failure.
export async function discoverInstagramAccount(token: string, fetcher: typeof fetch = fetch, businessId = ""):
  Promise<{ account: { id: string; username: string } | null; tried: Array<{ path: string; status: number; error?: string }> }> {
  const tried: Array<{ path: string; status: number; error?: string }> = [];
  const host = graphHostFor(token);
  const get = async (path: string) => {
    const response = await fetcher(`${host}${path}`, { headers: { authorization: `Bearer ${token}` } });
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    tried.push({ path: path.split("?")[0]!, status: response.status, error: (body?.error as { message?: string } | undefined)?.message?.slice(0, 120) });
    return response.ok ? body : null;
  };
  const pick = (list: unknown): { id: string; username: string } | null => {
    const first = (list as { data?: Array<{ id?: string; username?: string; instagram_business_account?: { id: string; username?: string } }> } | null)?.data
      ?.map((item) => item.instagram_business_account ?? item).find((item) => item && typeof item.id === "string");
    return first?.id ? { id: first.id, username: first.username ?? "" } : null;
  };
  if (host === INSTAGRAM_LOGIN_GRAPH) {
    const me = await get("/me?fields=user_id,username");
    if (me && typeof me.user_id === "string") return { account: { id: me.user_id, username: String(me.username ?? "") }, tried };
    return { account: null, tried };
  }
  await get("/me?fields=id,name");
  const candidates = ["/me/accounts?fields=instagram_business_account{id,username}", "/me/instagram_accounts?fields=id,username"];
  if (businessId) candidates.push(`/${businessId}/owned_instagram_accounts?fields=id,username`, `/${businessId}/instagram_business_accounts?fields=id,username`, `/${businessId}/instagram_accounts?fields=id,username`);
  for (const path of candidates) {
    const account = pick(await get(path));
    if (account) return { account, tried };
  }
  return { account: null, tried };
}

export const INSTAGRAM_CAPTION_LIMIT = 2200;
export const INSTAGRAM_HASHTAG_LIMIT = 30;
export const INSTAGRAM_CAROUSEL_MAX = 10;

export class PlatformError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly code?: string, readonly status?: number) {
    super(message); this.name = "PlatformError";
  }
}

export interface InstagramOptions {
  token: string;
  igUserId: string;
  fetcher?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  pollAttempts?: number;
}

export interface PublishInput { imageUrls: string[]; caption: string; }
export interface PublishOutput { id: string; permalink: string | null; }

export class InstagramPublisher {
  readonly platform = "INSTAGRAM" as const;
  private readonly fetcher: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: InstagramOptions) {
    if (!options.token) throw new PlatformError("instagram_token_not_configured", false, "instagram_token_not_configured");
    if (!/^\d{5,30}$/.test(options.igUserId)) throw new PlatformError("instagram_user_id_not_configured", false, "instagram_user_id_not_configured");
    this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async account(): Promise<{ id: string; username: string }> {
    const data = await this.call<{ id: string; username: string }>("GET", `/${this.options.igUserId}`, { fields: "id,username" });
    return { id: data.id, username: data.username };
  }

  async publishingLimit(): Promise<{ usage: number; total: number }> {
    const data = await this.call<{ data?: Array<{ quota_usage?: number; config?: { quota_total?: number } }> }>(
      "GET", `/${this.options.igUserId}/content_publishing_limit`, { fields: "quota_usage,config" });
    const row = data.data?.[0];
    return { usage: Number(row?.quota_usage ?? 0), total: Number(row?.config?.quota_total ?? 50) };
  }

  async publish(input: PublishInput): Promise<PublishOutput> {
    const urls = input.imageUrls.slice(0, INSTAGRAM_CAROUSEL_MAX);
    if (!urls.length) throw new PlatformError("no_media", false, "no_media");
    const caption = clampCaption(input.caption);
    const limit = await this.publishingLimit();
    if (limit.usage >= limit.total) throw new PlatformError("instagram_publishing_limit_reached", true, "instagram_publishing_limit_reached");
    let creationId: string;
    if (urls.length === 1) {
      creationId = (await this.call<{ id: string }>("POST", `/${this.options.igUserId}/media`, { image_url: urls[0]!, caption })).id;
    } else {
      const children: string[] = [];
      for (const url of urls) {
        children.push((await this.call<{ id: string }>("POST", `/${this.options.igUserId}/media`, { image_url: url, is_carousel_item: "true" })).id);
      }
      for (const child of children) await this.waitReady(child);
      creationId = (await this.call<{ id: string }>("POST", `/${this.options.igUserId}/media`,
        { media_type: "CAROUSEL", children: children.join(","), caption })).id;
    }
    await this.waitReady(creationId);
    const published = await this.call<{ id: string }>("POST", `/${this.options.igUserId}/media_publish`, { creation_id: creationId });
    let permalink: string | null = null;
    try { permalink = (await this.call<{ permalink?: string }>("GET", `/${published.id}`, { fields: "permalink" })).permalink ?? null; } catch { /* optional */ }
    return { id: published.id, permalink };
  }

  private async waitReady(containerId: string): Promise<void> {
    const attempts = this.options.pollAttempts ?? 10;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const status = await this.call<{ status_code?: string }>("GET", `/${containerId}`, { fields: "status_code" });
      if (status.status_code === "FINISHED" || status.status_code === "PUBLISHED") return;
      if (status.status_code === "ERROR" || status.status_code === "EXPIRED") throw new PlatformError(`container_${status.status_code.toLowerCase()}`, false, "container_failed");
      await this.sleep(3000);
    }
    throw new PlatformError("container_not_ready", true, "container_not_ready");
  }

  private async call<T>(method: "GET" | "POST", path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(`${graphHostFor(this.options.token)}${path}`);
    const body = new URLSearchParams(params);
    let response: Response;
    try {
      if (method === "GET") {
        for (const [key, value] of body) url.searchParams.set(key, value);
        response = await this.fetcher(url.toString(), { headers: { authorization: `Bearer ${this.options.token}` } });
      } else {
        response = await this.fetcher(url.toString(), { method, body, headers: { authorization: `Bearer ${this.options.token}`, "content-type": "application/x-www-form-urlencoded" } });
      }
    } catch {
      throw new PlatformError("instagram_network_error", true, "network");
    }
    if (!response.ok) {
      let code = `http_${response.status}`; let message = `Instagram API HTTP ${response.status}`;
      try {
        const error = (await response.json() as { error?: { code?: number; error_subcode?: number; message?: string } }).error;
        if (error?.code) code = `meta_${error.code}${error.error_subcode ? `_${error.error_subcode}` : ""}`;
        if (error?.message) message = error.message.slice(0, 200);
      } catch { /* keep defaults */ }
      // 4/17/32/613 = rate limits, 2207042 = publishing cap; 5xx = transient.
      const retryable = response.status >= 500 || response.status === 429 || /meta_(4|17|32|613)\b|2207042/.test(code);
      throw new PlatformError(message, retryable, code, response.status);
    }
    return await response.json() as T;
  }
}

export function clampCaption(caption: string): string {
  let tagCount = 0;
  const limited = caption.replace(/#[^\s#]+/g, (tag) => (++tagCount <= INSTAGRAM_HASHTAG_LIMIT ? tag : "")).replace(/[ \t]+\n/g, "\n").trim();
  return [...limited].slice(0, INSTAGRAM_CAPTION_LIMIT).join("");
}
