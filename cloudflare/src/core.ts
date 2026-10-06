export type CandidateStatus = "Draft" | "Pending" | "Approved" | "Rejected" | "Published" | "Failed";
export type RiskLevel = "Safe" | "Review" | "Sensitive" | "Blocked";
export type GenerationType = "Original" | "Merged" | "Rewrite";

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

const rules: ReadonlyArray<{ reason: string; expression: RegExp }> = [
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
    : privacyScore >= 40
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
