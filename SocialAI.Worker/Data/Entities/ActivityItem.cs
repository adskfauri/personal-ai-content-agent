namespace SocialAI.Worker.Data.Entities;

public sealed class ActivityItem
{
    public long Id { get; set; }
    public string Source { get; set; } = string.Empty;
    public string ActivityType { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;
    public string SourceId { get; set; } = string.Empty;
    public string? SourceUrl { get; set; }
    public DateTimeOffset ActivityDate { get; set; }
    public bool Processed { get; set; }
    public DateTimeOffset RegisteredAt { get; set; }
}
