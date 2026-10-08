export type CandidateStatus = "Draft" | "Pending" | "Approved" | "Rejected" | "Published" | "Failed";
export type RiskLevel = "Safe" | "Review" | "Sensitive" | "Blocked";
export type GenerationType = "Original" | "Merged" | "Rewrite";
export type PublicationState = "Idle" | "DryRunSimulated" | "Publishing" | "Succeeded" | "Failed" | "Uncertain" | "UnverifiedLegacy";
// SocialAI allows up to 800 characters. The Threads API's main text field is
// 500 characters; longer SocialAI posts use the native text_attachment field.
export const THREADS_TEXT_LIMIT = 800;
export const THREADS_MAIN_TEXT_LIMIT = 500;
export const THREADS_ATTACHMENT_TEXT_LIMIT = 10_000;
export const DEFAULT_KST_SLOTS = ["18:00", "19:00", "20:00", "21:00"] as const;

export interface ContentScoreBreakdown {
  quality: number;
  interest: number;
  hook: number;
  personalRelevance: number;
  freshness: number;
  safety: number;
  duplicate: number;
  total: number;
}

export interface ScoredQueueItem { contentScore: number; risk: RiskLevel; duplicateCheckPassed: boolean; }

const meaningfulTechWords = /\b(?:AI|LLM|Cloudflare|Worker|Docker|Git|OAuth|ASP\.NET|JavaScript|TypeScript|Cloud|Linux|Network|Automation|API|Architecture|D1|Threads|OAuth|인증|자동화|성능|보안|리팩터링|장애|오류|문제|해결|배포|구조|설계|비용|개선|학습|트러블슈팅)\b/i;
const lowValueGithubActivity = /(?:\b(?:readme|typo|spelling|version bump|bump version|formatting|format only|lint|chore|lockfile|package-lock|pnpm-lock|yarn\.lock|dependabot)\b|오타|맞춤법|버전만|버전 숫자|공백 정리|포맷만|README만|문서 오타)/i;

export function isMeaningfulGithubActivity(title: string, content: string): boolean {
  const material = `${title}\n${content}`.trim();
  if (material.length < 18 || lowValueGithubActivity.test(material)) return false;
  return meaningfulTechWords.test(material) || /\b(?:fix|bug|feature|implement|refactor|perf|security|auth|migrat|automation|release|deploy|error|incident)\b/i.test(material);
}

export function scoreCandidateContent(input: {
  title: string;
  content: string;
  sourceType: string;
  privacyScore?: number;
  duplicateSimilarity?: number;
  freshnessDays?: number;
}): ContentScoreBreakdown {
  const content = input.content.trim();
  const length = [...content].length;
  const sentenceCount = content.split(/[.!?。！？\n]+/).filter((part) => part.trim().length >= 8).length;
  const quality = clamp(Math.round(35 + Math.min(28, length / 12) + Math.min(20, sentenceCount * 5) - (length > THREADS_TEXT_LIMIT ? 40 : 0)), 0, 100);
  const interest = meaningfulTechWords.test(`${input.title} ${content}`) ? 82 : 55;
  const firstLine = content.split(/\r?\n/)[0] ?? "";
  const hook = clamp(52 + (firstLine.length >= 12 && firstLine.length <= 70 ? 20 : 0) + (/[?？！!]|왜|문제|생각보다|결론/.test(firstLine) ? 18 : 0), 0, 100);
  const source = input.sourceType.toLowerCase();
  const personalRelevance = source === "manual" || source === "github" || source === "evergreen" || source === "performance" ? 92 : 58;
  const freshness = clamp(100 - Math.max(0, input.freshnessDays ?? 0) * 2, 25, 100);
  const safety = clamp(100 - (input.privacyScore ?? 0) * 2, 0, 100);
  const similarity = input.duplicateSimilarity ?? 0;
  const duplicate = clamp(Math.round(100 * (1 - similarity)), 0, 100);
  const total = Math.round(quality * 0.26 + interest * 0.18 + hook * 0.12 + personalRelevance * 0.18 + freshness * 0.10 + safety * 0.10 + duplicate * 0.06);
  return { quality, interest, hook, personalRelevance, freshness, safety, duplicate, total };
}

export function semanticSimilarity(left: string, right: string): number {
  const a = similarityTokens(left);
  const b = similarityTokens(right);
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  return shared / (a.size + b.size - shared);
}

export function pickWeighted<T extends ScoredQueueItem>(items: readonly T[], random = Math.random): T | null {
  const eligible = items.filter((item) => item.risk === "Safe" || item.risk === "Review")
    .filter((item) => item.duplicateCheckPassed && item.contentScore >= 60);
  if (!eligible.length) return null;
  const weights = eligible.map((item) => Math.exp((item.contentScore - 60) / 18));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = Math.min(0.999999999, Math.max(0, random())) * total;
  for (let index = 0; index < eligible.length; index++) {
    cursor -= weights[index] ?? 0;
    if (cursor < 0) return eligible[index] ?? null;
  }
  return eligible.at(-1) ?? null;
}

function similarityTokens(value: string): Set<string> {
  const normalized = value.toLowerCase().normalize("NFKC").replace(/https?:\/\/\S+/g, " ");
  const tokens = new Set(normalized.match(/[a-z0-9]+|[가-힣]+/g) ?? []);
  const stopWords = new Set(["그리고", "하지만", "그래서", "정말", "이제", "그냥", "위해", "대한", "에서", "으로", "하는", "있는", "했다", "한다", "있다", "없다", "the", "and", "with", "that", "this", "from", "have", "into"]);
  const result = new Set<string>();
  for (const token of tokens) {
    if (token.length < 2 || stopWords.has(token)) continue;
    result.add(token);
    if (/[가-힣]/.test(token)) {
      for (let index = 0; index + 1 < token.length; index++) result.add(token.slice(index, index + 2));
    }
  }
  return result;
}

function clamp(value: number, minimum: number, maximum: number): number { return Math.min(maximum, Math.max(minimum, value)); }

export interface Candidate {
  id: string;
  topic: string;
  content: string;
  scheduledAtUtc: string;
  status: CandidateStatus;
  risk: RiskLevel;
  contentScore: number;
  privacyScore: number;
  sourceActivityIds: string[];
  generationType: GenerationType;
  parentCandidateIds: string[];
  createdAtUtc: string;
  updatedAtUtc: string;
  promptOption: string | null;
  lastPublishResult: string | null;
  correlationId: string | null;
  sourceTypes?: string | null;
}

export interface SanitizationResult {
  sanitizedContent: string;
  risk: RiskLevel;
  privacyScore: number;
  reasons: string[];
}

export interface ParsedMarkdown {
  raw: string;
  body: string;
  metadata: Record<string, string | string[]>;
  sourceType: string;
  contentType: string;
  title: string;
  tags: string[];
}

export interface ContentPreflight {
  allowed: boolean;
  reasons: string[];
  sanitizedContent: string;
  risk: RiskLevel;
  privacyScore: number;
}

export interface ParsedGeneratedPost {
  title: string;
  content: string;
}

export function parseGeneratedPosts(value: string): ParsedGeneratedPost[] {
  const cleaned = value.trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  if (!cleaned) return [];

  const normalize = (items: unknown[]): ParsedGeneratedPost[] => items
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
    .map((item) => ({
      title: typeof item.title === "string" ? item.title.trim() : "",
      content: typeof item.content === "string" ? item.content.trim() : "",
    }))
    .filter((item) => item.content.length > 0);

  const candidates = [cleaned, cleaned.match(/\{[\s\S]*\}/)?.[0], cleaned.match(/\[[\s\S]*\]/)?.[0]]
    .filter((item): item is string => Boolean(item));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (Array.isArray(parsed)) return normalize(parsed);
      if (parsed && typeof parsed === "object") {
        const object = parsed as Record<string, unknown>;
        for (const key of ["posts", "items", "candidates"]) {
          if (Array.isArray(object[key])) return normalize(object[key] as unknown[]);
        }
        const single = normalize([object]);
        if (single.length) return single;
      }
    } catch {
      // Some small instruction models add prose around otherwise usable output.
    }
  }

  const plain = cleaned
    .replace(/^(?:본문|content)\s*[:：]\s*/i, "")
    .trim();
  if (plain.length >= 40 && !/[\[{][\s\S]*[\]}]/.test(plain)
    && !/(?:작성할 수 없|정보가 부족|제공할 수 없|cannot|insufficient information)/i.test(plain)) {
    return [{ title: "", content: plain }];
  }
  return [];
}

const rules: ReadonlyArray<{ reason: string; expression: RegExp }> = [
  { reason: "secret", expression: /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|$)/g },
  { reason: "secret", expression: /\b(?:[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD))\s*[:=]\s*["']?[^\s"';]{8,}["']?/gi },
  { reason: "secret", expression: /\b(?:GOCSPX-[A-Za-z0-9_-]{8,}|ya29\.[A-Za-z0-9._-]{12,}|EA[A-Z0-9]{10,}|sk_live_[A-Za-z0-9_-]{8,}|cfpat_[A-Za-z0-9_-]{8,})\b/gi },
  {
    reason: "secret",
    expression: /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[opusr]_[A-Za-z0-9]{20,}|bearer\s+[A-Za-z0-9._~-]{16,}|(?:api[_-]?key|token|password|secret)\s*[:=]\s*[^\s;]{8,})/gi,
  },
  { reason: "email", expression: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  { reason: "phone", expression: /\b01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}\b/g },
  {
    reason: "private_ip",
    expression: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g,
  },
  { reason: "internal_url", expression: /https?:\/\/(?:localhost|127\.0\.0\.1|[^\s/]+\.(?:local|internal|corp))\S*/gi },
  { reason: "db_identifier", expression: /\b(?:dbo\.)?(?:usp?|sp|proc|tbl|table)_[A-Za-z0-9_]+\b/gi },
  { reason: "ticket", expression: /\b[A-Z]{2,10}-\d{2,10}\b/g },
];

export function sanitize(value: string, blockedTerms: string[] = []): SanitizationResult {
  let result = value;
  const reasons: string[] = [];
  for (const rule of rules) {
    rule.expression.lastIndex = 0;
    if (!rule.expression.test(result)) continue;
    reasons.push(rule.reason);
    rule.expression.lastIndex = 0;
    result = result.replace(rule.expression, `[${rule.reason.toUpperCase()}]`);
  }

  for (const term of blockedTerms.filter(Boolean)) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const expression = new RegExp(escaped, "gi");
    if (!expression.test(result)) continue;
    reasons.push("blocked_term");
    result = result.replace(expression, "[PRIVATE_TERM]");
  }

  const uniqueReasons = [...new Set(reasons)];
  const privacyScore = Math.min(100, uniqueReasons.length * 50);
  const risk: RiskLevel = uniqueReasons.includes("blocked_term")
    ? "Blocked"
    : uniqueReasons.includes("secret") || privacyScore >= 100
      ? "Sensitive"
      : privacyScore > 0
        ? "Review"
        : "Safe";
  return { sanitizedContent: result.trim(), risk, privacyScore, reasons: uniqueReasons };
}

export function canTransition(current: CandidateStatus, target: CandidateStatus): boolean {
  return (
    (current === "Draft" && target === "Pending") ||
    (current === "Pending" && (target === "Approved" || target === "Rejected")) ||
    (current === "Failed" && target === "Approved") ||
    (current === "Approved" && target === "Pending") ||
    (current === "Rejected" && target === "Pending")
  );
}

export function isPublishEligible(candidate: Candidate, now = new Date()): boolean {
  return (
    candidate.status === "Approved" &&
    (candidate.risk === "Safe" || candidate.risk === "Review") &&
    Date.parse(candidate.scheduledAtUtc) <= now.getTime()
  );
}

export function resolveKstSlotUtc(now: Date, slot: string): string {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(slot)) throw new Error(`Invalid slot: ${slot}`);
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const date = kst.toISOString().slice(0, 10);
  return new Date(`${date}T${slot}:00+09:00`).toISOString();
}

export function nextAvailableKstSlot(now: Date, occupiedUtc: ReadonlySet<string>, slots: readonly string[] = DEFAULT_KST_SLOTS): string {
  for (let dayOffset = 0; dayOffset < 366; dayOffset++) {
    const probe = new Date(now.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    for (const slot of slots) {
      const value = resolveKstSlotUtc(probe, slot);
      if (Date.parse(value) <= now.getTime()) continue;
      if (!occupiedUtc.has(value)) return value;
    }
  }
  throw new Error("No available schedule slot");
}

export function validateManualSchedule(value: string, now = new Date()): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error("invalid_schedule");
  if (parsed.getTime() <= now.getTime()) throw new Error("schedule_must_be_future");
  return parsed.toISOString();
}

export function stripMarkdownMetadata(value: string): string {
  let result = value.replace(/^\uFEFF/, "");
  result = result.replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/, "");
  result = result
    .replace(/^\s*(?:source|date|tags|출처|날짜|태그)\s*:\s*.*$/gim, "")
    .replace(/^#{1,6}\s+(?:배경|핵심 내용|배운 점)\s*$/gim, "")
    .replace(/```(?:json|yaml|yml)?\s*[\s\S]*?```/gi, (block) => block.length > 1200 ? "" : block)
    .replace(/\n{3,}/g, "\n\n");
  return result.trim();
}

export function parseMarkdown(value: string): ParsedMarkdown {
  const raw = value.replace(/^\uFEFF/, "").trim();
  const metadata: Record<string, string | string[]> = {};
  let body = raw;
  const match = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (match) {
    body = raw.slice(match[0].length).trim();
    const lines = match[1]!.split(/\r?\n/);
    let listKey: string | null = null;
    for (const line of lines) {
      const item = line.match(/^\s*-\s+(.+)$/);
      if (item && listKey) {
        const current = Array.isArray(metadata[listKey]) ? metadata[listKey] as string[] : [];
        metadata[listKey] = [...current, item[1]!.trim()];
        continue;
      }
      const pair = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!pair) { listKey = null; continue; }
      const key = pair[1]!.toLowerCase();
      const text = pair[2]!.trim();
      listKey = key;
      if (/^\[.*\]$/.test(text)) {
        metadata[key] = text.slice(1, -1).split(",").map((part) => part.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
      } else {
        metadata[key] = text;
      }
    }
  }
  const tagsValue = metadata.tags;
  const tags = Array.isArray(tagsValue) ? tagsValue : typeof tagsValue === "string" ? tagsValue.split(",").map((tag) => tag.trim()).filter(Boolean) : [];
  const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const titleValue = typeof metadata.title === "string" ? metadata.title.trim() : "";
  const source = typeof metadata.source === "string" ? metadata.source.trim() : "manual";
  const type = typeof metadata.type === "string" ? metadata.type.trim() : "Learning";
  return {
    raw,
    body,
    metadata,
    sourceType: source || "manual",
    contentType: type || "Learning",
    title: titleValue || heading || body.split(/\r?\n|[.!?。]/).map((item) => item.trim()).find(Boolean)?.slice(0, 80) || "새 원재료",
    tags,
  };
}

export function preflightContent(value: string, blockedTerms: string[] = [], sourceRisk: RiskLevel = "Safe"): ContentPreflight {
  const cleaned = sanitize(value, blockedTerms);
  const plain = stripMarkdownMetadata(cleaned.sanitizedContent)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`\-[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const reasons = [...cleaned.reasons];
  if (sourceRisk === "Sensitive" || sourceRisk === "Blocked") reasons.push("source_privacy_requires_review");
  if (plain.length < 80) reasons.push("too_short");
  if (/^(?:npm|pnpm|yarn|dotnet|msbuild|git)\s|(?:error|warning)\s+[A-Z]{1,5}\d+|^at\s+\S+\s+\(/gim.test(value)) reasons.push("log_like_content");
  if (/(?:node_modules|\bbin[\\/]|\bobj[\\/]|TestResults|dist[\\/]|build[\\/])/i.test(value)) reasons.push("generated_or_build_output");
  const blocked = sourceRisk === "Sensitive" || sourceRisk === "Blocked" || cleaned.risk === "Sensitive" || cleaned.risk === "Blocked"
    || reasons.some((reason) => ["too_short", "log_like_content", "generated_or_build_output"].includes(reason));
  const riskOrder: RiskLevel[] = ["Safe", "Review", "Sensitive", "Blocked"];
  const risk = riskOrder.indexOf(sourceRisk) > riskOrder.indexOf(cleaned.risk) ? sourceRisk : cleaned.risk;
  return { allowed: !blocked, reasons: [...new Set(reasons)], sanitizedContent: cleaned.sanitizedContent, risk, privacyScore: cleaned.privacyScore };
}

export function validateThreadsText(value: string): { valid: boolean; length: number; error?: string } {
  const length = [...value.trim()].length;
  if (length === 0) return { valid: false, length, error: "content_required" };
  if (length > THREADS_TEXT_LIMIT) return { valid: false, length, error: "threads_text_too_long" };
  return { valid: true, length };
}

export function splitThreadsTextForPublish(value: string): { text: string; textAttachment?: string } {
  const characters = [...value.trim()];
  if (characters.length <= THREADS_MAIN_TEXT_LIMIT) return { text: characters.join("") };

  // Prefer a paragraph, sentence, or word boundary near the main-text limit.
  // Do not discard or rewrite characters: the remainder becomes an attachment.
  const lowerBound = THREADS_MAIN_TEXT_LIMIT - 100;
  let splitAt = THREADS_MAIN_TEXT_LIMIT;
  let bestPriority = 0;
  for (let index = lowerBound; index < THREADS_MAIN_TEXT_LIMIT; index++) {
    const current = characters[index] ?? "";
    const previous = characters[index - 1] ?? "";
    const priority = current === "\n" && characters[index + 1] === "\n" ? 3
      : /[.!?。！？]/u.test(previous) && /\s/u.test(current) ? 2
        : /\s/u.test(current) ? 1 : 0;
    if (priority > 0 && priority >= bestPriority) {
      splitAt = Math.min(THREADS_MAIN_TEXT_LIMIT, index + (priority === 3 ? 2 : 1));
      bestPriority = priority;
    }
    if (bestPriority === 3) break;
  }
  return {
    text: characters.slice(0, splitAt).join(""),
    textAttachment: characters.slice(splitAt).join(""),
  };
}

export type PublishErrorCategory = "Authentication" | "RateLimit" | "Content" | "Network" | "Platform" | "UnknownResult" | "Unknown";

export function classifyPublishError(status: number, phase: "create" | "publish", timedOut = false): {
  category: PublishErrorCategory;
  retryable: boolean;
  uncertain: boolean;
} {
  if ((timedOut || status === 0 || status === 408) && phase === "publish") return { category: "UnknownResult", retryable: false, uncertain: true };
  if (timedOut || status === 0 || status === 408) return { category: "Network", retryable: phase === "create", uncertain: false };
  if (status === 401 || status === 403) return { category: "Authentication", retryable: false, uncertain: false };
  if (status === 429) return { category: "RateLimit", retryable: true, uncertain: false };
  if (status === 400 || status === 422) return { category: "Content", retryable: false, uncertain: false };
  if (status >= 500) return { category: "Platform", retryable: phase === "create", uncertain: phase === "publish" };
  return { category: "Unknown", retryable: false, uncertain: phase === "publish" };
}

export async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((item) => item.toString(16).padStart(2, "0")).join("");
}

export function json<T>(value: T, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}
