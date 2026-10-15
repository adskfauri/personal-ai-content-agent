using System.ComponentModel.DataAnnotations.Schema;

namespace SocialAI.Worker.Data.Entities;

public sealed class ContentItem
{
    public long Id { get; set; }
    public string Topic { get; set; } = string.Empty;
    public string Summary { get; set; } = string.Empty;
    public string ThreadsText { get; set; } = string.Empty;
    public string XText { get; set; } = string.Empty;
    public string Category { get; set; } = string.Empty;
    public string ContentType { get; set; } = string.Empty;
    public string Problem { get; set; } = string.Empty;
    public string Learning { get; set; } = string.Empty;
    public string Decision { get; set; } = string.Empty;
    public string SourceActivityIds { get; set; } = string.Empty;
    public string SourceReferences { get; set; } = string.Empty;
    public int Score { get; set; }
    [NotMapped]
    public int ContentScore { get => Score; set => Score = value; }
    public int TechnicalValue { get; set; }
    public int ShareValue { get; set; }
    public int MarketingValue { get; set; }
    public int Novelty { get; set; }
    public int PrivacyRisk { get; set; }
    [NotMapped]
    public int PrivacyScore { get => PrivacyRisk; set => PrivacyRisk = value; }
    public DateTimeOffset? ScheduledAt { get; set; }
    public int Sequence { get; set; }
    public ContentStatus Status { get; set; } = ContentStatus.Draft;
    public string ContentHash { get; set; } = string.Empty;
    public DateTimeOffset CreatedAt { get; set; }
    public ICollection<PublishLog> PublishLogs { get; set; } = [];
}

public enum ContentStatus
{
    Draft,
    Candidate,
    Ready,
    Scheduled,
    Published,
    PartialFailed,
    Blocked,
    Failed,
    Processing
}
