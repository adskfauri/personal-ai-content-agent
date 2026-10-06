using SocialAI.Cloud.Domain;

namespace SocialAI.Cloud.Contracts;

public sealed record ActivityUploadRequest(
    string? Id,
    string SourceType,
    string SourceId,
    DateTimeOffset CreatedAtUtc,
    string Title,
    string Content,
    string Category,
    string? CorrelationId);

public sealed record CandidateEditRequest(string Content, bool Approve);
public sealed record CandidateMergeRequest(IReadOnlyCollection<string> CandidateIds, string? Style);
public sealed record CandidateSaveRequest(ContentCandidate Candidate);
public sealed record CandidateRewriteRequest(string Style);
public sealed record PushSubscriptionRequest(string Endpoint, PushKeys Keys);
public sealed record PushKeys(string P256Dh, string Auth);
