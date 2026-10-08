namespace SocialAI.Worker.Data.Entities;

public sealed class PublishLog
{
    public long Id { get; set; }
    public long ContentId { get; set; }
    public ContentItem Content { get; set; } = null!;
    public string Platform { get; set; } = string.Empty;
    public string? RemotePostId { get; set; }
    public PublishStatus Status { get; set; }
    public int? HttpStatusCode { get; set; }
    public string? ErrorMessage { get; set; }
    public int RetryCount { get; set; }
    public DateTimeOffset? PublishedAt { get; set; }
    public DateTimeOffset RegisteredAt { get; set; }
}

public enum PublishStatus
{
    Success,
    Failed,
    DryRun,
    Uncertain
}
