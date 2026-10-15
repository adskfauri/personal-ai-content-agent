namespace SocialAI.LocalAiAgent;

public sealed record OllamaModel(string ModelId, long SizeBytes, DateTimeOffset? ModifiedAtUtc);

public sealed record AgentJob(
    string JobId,
    string JobType,
    string Action,
    string ModelId,
    string Prompt,
    int MaxTokens,
    double Temperature,
    string LeaseToken,
    DateTimeOffset LeaseExpiresAtUtc);

public sealed record OllamaMetrics(
    double? LoadDurationMs,
    double TotalDurationMs,
    int? OutputTokens,
    double? TokensPerSecond,
    double? CpuUsagePercent,
    long? WorkingSetBytes,
    bool? GpuUsed,
    bool ColdStart);

public sealed record OllamaGeneration(string Result, OllamaMetrics Metrics);

public sealed record AgentResultRequest(
    string AgentId,
    string LeaseToken,
    string Status,
    string? Result,
    string? ErrorCode,
    string? ErrorMessage,
    bool Retryable,
    OllamaMetrics? Metrics);
