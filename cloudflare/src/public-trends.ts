export type PublicTrendSourceKey = "hackernews" | "arxiv" | "cloudflare";
export type PublicTrendCategory = "AI" | "DEVELOPMENT";

export interface PublicTrendItem {
  sourceKey: PublicTrendSourceKey;
  category: PublicTrendCategory;
  title: string;
  description: string;
  permalink: string;
  publishedAtUtc: string | null;
}

export interface PublicTrendSourceResult {
  sourceKey: PublicTrendSourceKey;
  sourceName: string;
  ok: boolean;
  count: number;
  reason?: "rate_limit_cooldown";
}

export interface PublicTrendFetchResult {
  items: PublicTrendItem[];
  sources: PublicTrendSourceResult[];
}

const SOURCE_NAMES: Record<PublicTrendSourceKey, string> = {
  hackernews: "Hacker News",
  arxiv: "arXiv",
  cloudflare: "Cloudflare",
};

const HACKER_NEWS_API = "https://hacker-news.firebaseio.com/v0";
const ARXIV_FEED = "https://export.arxiv.org/rss/cs.AI+cs.CL+cs.LG+cs.SE";
const CLOUDFLARE_FEED = "https://developers.cloudflare.com/changelog/rss/workers-ai.xml";
const FEED_BYTE_LIMIT = 3_000_000;
const HACKER_NEWS_ITEM_LIMIT = 15;
const RSS_ITEM_LIMIT = 30;

function cleanText(value: string, limit: number): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([\da-f]{1,6});?/gi, (_match, hex: string) => codePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d{1,7});?/g, (_match, decimal: string) => codePoint(Number.parseInt(decimal, 10)))
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ").trim().slice(0, limit);
}

function codePoint(value: number): string {
  return Number.isInteger(value) && value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
    ? String.fromCodePoint(value) : " ";
}

function field(block: string, tagNames: string[]): string {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const content = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`, "i").exec(block)?.[1];
    if (content) return content;
  }
  return "";
}

function rssLink(block: string): string {
  const atom = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?\s*>/i.exec(block)?.[1];
  if (atom) return atom;
  return cleanText(field(block, ["link"]), 1200);
}

function publicHttpsUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password || !host || host === "localhost"
      || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")
      || /^(?:127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) || host === "::1" || host.startsWith("fc") || host.startsWith("fe80")) return null;
    url.hash = "";
    return url.toString().slice(0, 1200);
  } catch { return null; }
}

function publishedDate(value: string): string | null {
  const timestamp = Date.parse(cleanText(value, 120));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function categoryFor(sourceKey: PublicTrendSourceKey, title: string, permalink: string, categoryHint = ""): PublicTrendCategory {
  if (sourceKey === "cloudflare") return "AI";
  if (sourceKey === "arxiv") return /cs\.(se|pl|os)|software engineering|operating systems|programming languages/i.test(`${categoryHint} ${permalink}`) ? "DEVELOPMENT" : "AI";
  return /\b(ai|llm|machine learning|deep learning|model|agent|neural|gpt|gemma|qwen|inference|openai|anthropic)\b|인공지능|머신러닝/i.test(title)
    ? "AI" : "DEVELOPMENT";
}

function parseFeed(xml: string, sourceKey: "arxiv" | "cloudflare"): PublicTrendItem[] {
  const blocks = [...xml.matchAll(/<(item|entry)\b[^>]*>[\s\S]*?<\/\1\s*>/gi)].slice(0, RSS_ITEM_LIMIT).map((match) => match[0]);
  const items: PublicTrendItem[] = [];
  for (const block of blocks) {
    const title = cleanText(field(block, ["title"]), 400);
    const description = cleanText(field(block, ["description", "summary", "content:encoded", "content"]), 1800);
    const categoryHint = cleanText(field(block, ["category", "dc:subject"]), 240);
    const permalink = publicHttpsUrl(rssLink(block));
    if (!title || !permalink) continue;
    items.push({ sourceKey, category: categoryFor(sourceKey, title, permalink, categoryHint), title, description, permalink,
      publishedAtUtc: publishedDate(field(block, ["pubDate", "published", "updated", "dc:date"])) });
  }
  return items;
}

async function readLimitedText(response: Response): Promise<string> {
  if (!response.ok) throw new Error("source_unavailable");
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > FEED_BYTE_LIMIT) throw new Error("source_payload_too_large");
  const body = await response.text();
  if (body.length > FEED_BYTE_LIMIT) throw new Error("source_payload_too_large");
  return body;
}

async function fetchFeed(url: string, sourceKey: "arxiv" | "cloudflare", fetcher: typeof fetch): Promise<PublicTrendItem[]> {
  const response = await fetcher(url, { headers: { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
    signal: AbortSignal.timeout(10_000), redirect: "error" });
  return parseFeed(await readLimitedText(response), sourceKey);
}

async function fetchHackerNews(fetcher: typeof fetch): Promise<PublicTrendItem[]> {
  const idsResponse = await fetcher(`${HACKER_NEWS_API}/topstories.json`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8_000) });
  if (!idsResponse.ok) throw new Error("source_unavailable");
  const ids = await idsResponse.json() as unknown;
  if (!Array.isArray(ids)) throw new Error("source_invalid_response");
  const selectedIds = ids.slice(0, HACKER_NEWS_ITEM_LIMIT).filter((id): id is number => Number.isSafeInteger(id) && id > 0);
  const records: Array<PublicTrendItem | null> = await Promise.all(selectedIds.map(async (id): Promise<PublicTrendItem | null> => {
    try {
      const response = await fetcher(`${HACKER_NEWS_API}/item/${id}.json`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8_000) });
      if (!response.ok) return null;
      const item = await response.json() as { id?: unknown; type?: unknown; title?: unknown; url?: unknown; time?: unknown; score?: unknown; descendants?: unknown; deleted?: unknown; dead?: unknown };
      if (item.type !== "story" || item.deleted || item.dead || typeof item.title !== "string") return null;
      const title = cleanText(item.title, 400);
      const permalink = publicHttpsUrl(typeof item.url === "string" ? item.url : `https://news.ycombinator.com/item?id=${id}`);
      if (!title || !permalink) return null;
      const points = Number.isSafeInteger(item.score) && Number(item.score) >= 0 ? Number(item.score) : null;
      const comments = Number.isSafeInteger(item.descendants) && Number(item.descendants) >= 0 ? Number(item.descendants) : null;
      const metadata = [points === null ? "" : `${points} points`, comments === null ? "" : `${comments} comments`].filter(Boolean).join(" · ");
      return { sourceKey: "hackernews" as const, category: categoryFor("hackernews", title, permalink), title,
        description: metadata, permalink, publishedAtUtc: typeof item.time === "number" ? publishedDate(new Date(item.time * 1000).toISOString()) : null };
    } catch { return null; }
  }));
  return records.filter((item): item is PublicTrendItem => item !== null);
}

export async function fetchPublicTrends(fetcher: typeof fetch = fetch, options: { arxivAllowed?: boolean } = {}): Promise<PublicTrendFetchResult> {
  const adapters = [
    ["hackernews", () => fetchHackerNews(fetcher)],
    ["arxiv", () => options.arxivAllowed === false ? Promise.resolve([]) : fetchFeed(ARXIV_FEED, "arxiv", fetcher)],
    ["cloudflare", () => fetchFeed(CLOUDFLARE_FEED, "cloudflare", fetcher)],
  ] as const;
  const settled = await Promise.all(adapters.map(async ([sourceKey, collect]) => {
    try { return { sourceKey, items: await collect(), ok: true }; }
    catch { return { sourceKey, items: [] as PublicTrendItem[], ok: false }; }
  }));
  const unique = new Map<string, PublicTrendItem>();
  for (const source of settled) for (const item of source.items) unique.set(`${item.sourceKey}:${item.permalink}`, item);
  return {
    items: [...unique.values()].sort((a, b) => Date.parse(b.publishedAtUtc ?? "") - Date.parse(a.publishedAtUtc ?? "")).slice(0, 80),
    sources: settled.map((item) => ({ sourceKey: item.sourceKey, sourceName: SOURCE_NAMES[item.sourceKey],
      ok: item.sourceKey === "arxiv" && options.arxivAllowed === false ? false : item.ok,
      count: item.items.length, ...(item.sourceKey === "arxiv" && options.arxivAllowed === false ? { reason: "rate_limit_cooldown" as const } : {}) })),
  };
}

export function publicTrendSourceName(sourceKey: PublicTrendSourceKey): string { return SOURCE_NAMES[sourceKey]; }
