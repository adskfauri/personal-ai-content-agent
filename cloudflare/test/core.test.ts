import { describe, expect, it } from "vitest";
import {
  THREADS_TEXT_LIMIT,
  THREADS_MAIN_TEXT_LIMIT,
  canTransition,
  classifyPublishError,
  isPublishEligible,
  nextAvailableKstSlot,
  parseGeneratedPosts,
  parseMarkdown,
  pickWeighted,
  preflightContent,
  resolveKstSlotUtc,
  scoreCandidateContent,
  sanitize,
  semanticSimilarity,
  isMeaningfulGithubActivity,
  stripMarkdownMetadata,
  splitThreadsTextForPublish,
  validateManualSchedule,
  validateThreadsText,
  type Candidate,
} from "../src/core";

function candidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    id: "candidate-1",
    topic: "Architecture",
    content: "safe content",
    scheduledAtUtc: "2026-10-06T09:00:00.000Z",
    status: "Pending",
    risk: "Safe",
    contentScore: 70,
    privacyScore: 0,
    sourceActivityIds: ["activity-1"],
    generationType: "Original",
    parentCandidateIds: [],
    createdAtUtc: "2026-10-06T08:00:00.000Z",
    updatedAtUtc: "2026-10-06T08:00:00.000Z",
    promptOption: null,
    lastPublishResult: null,
    correlationId: null,
    ...overrides,
  };
}

describe("privacy sanitizer", () => {
  it("masks secrets and internal identifiers and fails closed", () => {
    const result = sanitize("dbo.usp_USER token=abcdefghijklmnop http://localhost/admin");
    expect(result.risk).toBe("Sensitive");
    expect(result.privacyScore).toBeGreaterThanOrEqual(40);
    expect(result.sanitizedContent).not.toContain("abcdefghijklmnop");
    expect(result.sanitizedContent).not.toContain("usp_USER");
  });

  it("keeps generalized technical learning safe", () => {
    expect(sanitize("ASP.NET 의존성을 인터페이스로 분리했다.")).toMatchObject({
      risk: "Safe",
      privacyScore: 0,
    });
  });

  it("masks blocked terms without case sensitivity", () => {
    const result = sanitize("InternalProject is private", ["internalproject"]);
    expect(result.sanitizedContent).toBe("[PRIVATE_TERM] is private");
    expect(result.risk).toBe("Blocked");
  });

  it("classifies one masked identifier as CHECK while credentials remain blocked", () => {
    expect(sanitize("작성자 owner@example.test 연락처를 마스킹한다.")).toMatchObject({
      risk: "Review",
      sanitizedContent: "작성자 [EMAIL] 연락처를 마스킹한다.",
    });
    expect(sanitize("secret=abcdefgh12345678").risk).toBe("Sensitive");
    expect(sanitize("owner@example.test 010-1234-5678").risk).toBe("Sensitive");
  });

  it.each(["GOCSPX-SYNTHETICSECRET123", "ya29.synthetic.oauth.fixture", "EAA123456789012345", "cfpat_syntheticfixture12345"])(
    "masks common credential formats %s before publishing", (credential) => {
      const result = sanitize(`학습 기록입니다. ${credential}`);
      expect(result.risk).toBe("Sensitive");
      expect(result.sanitizedContent).not.toContain(credential);
    },
  );
});

describe("publication gate", () => {
  it.each(["Pending", "Rejected", "Published", "Failed"] as const)("blocks %s", (status) => {
    expect(isPublishEligible(candidate({ status }), new Date("2026-10-06T10:00:00Z"))).toBe(false);
  });

  it("allows only an approved, due, safe candidate", () => {
    expect(isPublishEligible(candidate({ status: "Approved" }), new Date("2026-10-06T10:00:00Z"))).toBe(true);
    expect(isPublishEligible(candidate({ status: "Approved", risk: "Sensitive" }), new Date("2026-10-06T10:00:00Z"))).toBe(false);
    expect(isPublishEligible(candidate({ status: "Approved" }), new Date("2026-10-06T08:00:00Z"))).toBe(false);
  });

  it("uses fail-closed transitions", () => {
    expect(canTransition("Pending", "Approved")).toBe(true);
    expect(canTransition("Pending", "Rejected")).toBe(true);
    expect(canTransition("Rejected", "Approved")).toBe(false);
    expect(canTransition("Rejected", "Pending")).toBe(true);
    expect(canTransition("Approved", "Pending")).toBe(true);
    expect(canTransition("Failed", "Approved")).toBe(true);
    expect(canTransition("Published", "Pending")).toBe(false);
  });
});

describe("KST schedule", () => {
  it("converts evening KST slots to UTC", () => {
    const now = new Date("2026-10-06T08:30:00Z");
    expect(resolveKstSlotUtc(now, "18:00")).toBe("2026-10-06T09:00:00.000Z");
    expect(resolveKstSlotUtc(now, "21:00")).toBe("2026-10-06T12:00:00.000Z");
  });

  it("skips past and occupied slots and crosses to the next day", () => {
    const now = new Date("2026-10-06T11:30:00Z"); // 20:30 KST
    const occupied = new Set(["2026-10-06T12:00:00.000Z"]);
    expect(nextAvailableKstSlot(now, occupied)).toBe("2026-10-07T09:00:00.000Z");
  });

  it("allows minute precision for future manual schedules", () => {
    expect(validateManualSchedule("2026-10-06T11:31:00Z", new Date("2026-10-06T11:30:00Z"))).toBe("2026-10-06T11:31:00.000Z");
  });

  it("rejects past manual schedules", () => {
    expect(() => validateManualSchedule("2026-10-06T11:29:00Z", new Date("2026-10-06T11:30:00Z"))).toThrow("schedule_must_be_future");
  });
});

describe("content preparation", () => {
  it("parses the shared Markdown frontmatter while preserving the raw document", () => {
    const markdown = "---\nsource: codex\ntype: ProblemSolving\ntitle: AI 사용량 절약\ntags:\n  - AI\n  - Cloudflare\n---\n# 배경\n선택한 글만 처리한다.";
    const parsed = parseMarkdown(markdown);
    expect(parsed).toMatchObject({ sourceType: "codex", contentType: "ProblemSolving", title: "AI 사용량 절약", tags: ["AI", "Cloudflare"] });
    expect(parsed.raw).toContain("source: codex");
    expect(parsed.body).toContain("선택한 글만 처리한다");
  });

  it("blocks obvious logs and secrets before any AI request", () => {
    expect(preflightContent("npm error\nnode_modules/package/index.js\n" + "로그".repeat(80)).allowed).toBe(false);
    expect(preflightContent("token=abcdefghijklmnop\n" + "설명".repeat(80))).toMatchObject({ allowed: false, risk: "Sensitive" });
  });

  it("allows substantial generalized learning content", () => {
    expect(preflightContent("처음에는 모든 로그를 자동 요약하려고 했다. 하지만 직접 해보니 필요한 원재료만 선택해서 처리해야 비용과 품질을 함께 관리할 수 있었다. 이제 등록과 AI 호출을 분리하고 실행 전에 예상 사용량을 확인한다.").allowed).toBe(true);
  });

  it("blocks masked private terms when the source was flagged before redaction", () => {
    expect(preflightContent("[PRIVATE_TERM]" + "일반적인 기술 설명 ".repeat(30), [], "Blocked")).toMatchObject({
      allowed: false,
      reasons: ["source_privacy_requires_review"],
    });
  });

  it("removes YAML frontmatter and internal authoring headings", () => {
    const markdown = "---\nsource: Codex\ndate: 2026-10-06\ntags: [ai]\n---\n# 배경\n\n실제 배운 내용\n\n## 핵심 내용\n구현했다.";
    const result = stripMarkdownMetadata(markdown);
    expect(result).not.toContain("source:");
    expect(result).not.toContain("# 배경");
    expect(result).toContain("실제 배운 내용");
  });

  it("counts Unicode code points and enforces the Threads text limit", () => {
    expect(validateThreadsText("가".repeat(THREADS_TEXT_LIMIT))).toMatchObject({ valid: true, length: THREADS_TEXT_LIMIT });
    expect(validateThreadsText("가".repeat(THREADS_TEXT_LIMIT + 1))).toMatchObject({ valid: false, error: "threads_text_too_long" });
    expect(validateThreadsText("가".repeat(THREADS_MAIN_TEXT_LIMIT + 1))).toMatchObject({ valid: true, length: THREADS_MAIN_TEXT_LIMIT + 1 });
  });

  it("keeps posts up to 800 characters publishable with a 500-character main text and attachment", () => {
    const source = `${"첫 문장입니다. ".repeat(55)}\n\n${"이어지는 설명입니다. ".repeat(15)}`;
    const split = splitThreadsTextForPublish(source);
    expect([...split.text].length).toBeLessThanOrEqual(THREADS_MAIN_TEXT_LIMIT);
    expect(split.textAttachment).toBeTruthy();
    expect(`${split.text}${split.textAttachment}`).toBe(source.trim());
    expect(validateThreadsText("가".repeat(800))).toMatchObject({ valid: true, length: 800 });
  });

  it("rejects empty final content", () => {
    expect(validateThreadsText("   ")).toMatchObject({ valid: false, error: "content_required" });
  });

  it("accepts reliable JSON object, legacy array, and fenced output", () => {
    expect(parseGeneratedPosts('{"posts":[{"title":"제목","content":"본문입니다"}]}')).toEqual([{ title: "제목", content: "본문입니다" }]);
    expect(parseGeneratedPosts('[{"title":"제목","content":"예전 형식"}]')).toEqual([{ title: "제목", content: "예전 형식" }]);
    expect(parseGeneratedPosts('```json\n{"posts":[{"title":"제목","content":"펜스 형식"}]}\n```')).toEqual([{ title: "제목", content: "펜스 형식" }]);
  });

  it("uses sufficiently long plain model output without spending a retry", () => {
    const content = "필요한 원재료만 골라 AI를 실행하면 비용을 줄이면서도 결과 품질에 더 집중할 수 있습니다. 실행 전 예상 사용량까지 확인해 보세요.";
    expect(parseGeneratedPosts(content)).toEqual([{ title: "", content }]);
    expect(parseGeneratedPosts("정보가 부족하여 작성할 수 없습니다.")).toEqual([]);
  });
});

describe("publication failure policy", () => {
  it("does not retry authentication or content failures", () => {
    expect(classifyPublishError(401, "create")).toMatchObject({ category: "Authentication", retryable: false, uncertain: false });
    expect(classifyPublishError(400, "create")).toMatchObject({ category: "Content", retryable: false, uncertain: false });
  });

  it("retries rate limiting and creation-side server failures", () => {
    expect(classifyPublishError(429, "create")).toMatchObject({ category: "RateLimit", retryable: true });
    expect(classifyPublishError(503, "create")).toMatchObject({ category: "Platform", retryable: true, uncertain: false });
  });

  it("marks publish-side timeout and server failure as uncertain", () => {
    expect(classifyPublishError(0, "publish", true)).toMatchObject({ category: "UnknownResult", retryable: false, uncertain: true });
    expect(classifyPublishError(503, "publish")).toMatchObject({ category: "Platform", retryable: false, uncertain: true });
  });
});

describe("Zero-Touch queue safeguards", () => {
  it("filters trivial GitHub edits while retaining implementation work", () => {
    expect(isMeaningfulGithubActivity("GitHub 개발 활동", "README 오타와 버전 숫자만 수정했다.")).toBe(false);
    expect(isMeaningfulGithubActivity("GitHub 개발 활동", "OAuth 로그인 오류의 원인을 찾아 세션 쿠키 처리를 수정했다.")).toBe(true);
  });

  it("uses token overlap to identify a rewritten Korean duplicate", () => {
    const similarity = semanticSimilarity("OAuth 로그인이 동작하지 않은 원인은 세션 쿠키 처리였다.", "세션 쿠키 설정 때문에 OAuth 로그인이 실패했다.");
    expect(similarity).toBeGreaterThan(0.25);
  });

  it("scores safety and duplicate penalties and excludes blocked queue items", () => {
    const score = scoreCandidateContent({ title: "OAuth 문제 해결", content: "OAuth 로그인 문제의 원인은 세션 쿠키 설정이었다.\n\n코드만 보지 말고 운영 설정도 함께 확인해야 한다.", sourceType: "GitHub" });
    expect(score.total).toBeGreaterThanOrEqual(60);
    expect(score.safety).toBe(100);
    expect(pickWeighted([
      { contentScore: 95, risk: "Blocked" as const, duplicateCheckPassed: true },
      { contentScore: 50, risk: "Safe" as const, duplicateCheckPassed: true },
      { contentScore: 90, risk: "Safe" as const, duplicateCheckPassed: false },
    ], () => 0.5)).toBeNull();
  });

  it("biases weighted selection toward higher scored safe candidates", () => {
    const low = { id: "low", contentScore: 60, risk: "Safe" as const, duplicateCheckPassed: true };
    const high = { id: "high", contentScore: 95, risk: "Review" as const, duplicateCheckPassed: true };
    expect(pickWeighted([low, high], () => 0.99)?.id).toBe("high");
  });
});
