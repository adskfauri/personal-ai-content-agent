namespace SocialAI.Cloud.Domain;

public enum CandidateStatus
{
    Draft,
    Pending,
    Approved,
    Rejected,
    Published,
    Failed
}

public enum RiskLevel
{
    Safe,
    Review,
    Sensitive,
    Blocked
}

public enum GenerationType
{
    Original,
    Merged,
    Rewrite
}

public sealed record ActivityRecord(
    string Id,
    string SourceType,
    string SourceId,
    DateTimeOffset CreatedAtUtc,
    string Title,
    string SanitizedContent,
    string Category,
    string ContentHash,
    DateTimeOffset SyncedAtUtc,
    bool Processed = false,
    string? RawContentLocation = null,
    string? CorrelationId = null);

public sealed record ContentCandidate(
    string Id,
    string Topic,
    string Content,
    DateTimeOffset ScheduledAtUtc,
    CandidateStatus Status,
    RiskLevel Risk,
    int ContentScore,
    int PrivacyScore,
    IReadOnlyCollection<string> SourceActivityIds,
    GenerationType GenerationType,
    IReadOnlyCollection<string> ParentCandidateIds,
    DateTimeOffset CreatedAtUtc,
    DateTimeOffset UpdatedAtUtc,
    string? PromptOption = null,
    string? LastPublishResult = null,
    string? CorrelationId = null);

public sealed record ApprovalHistoryRecord(
    string Id,
    string CandidateId,
    CandidateStatus PreviousStatus,
    CandidateStatus NewStatus,
    string Channel,
    string Actor,
    DateTimeOffset CreatedAtUtc);

public sealed record PushSubscriptionRecord(
    string Id,
    string Endpoint,
    string P256Dh,
    string Auth,
    DateTimeOffset CreatedAtUtc);

public sealed record UsageRecord(
    string Id,
    DateOnly Date,
    string Provider,
    string Model,
    int PromptTokens,
    int CompletionTokens,
    decimal EstimatedCost,
    string Purpose,
    DateTimeOffset CreatedAtUtc);
