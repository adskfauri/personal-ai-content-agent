using System.ComponentModel.DataAnnotations;

namespace SocialAI.Worker.Options;

public sealed class ExternalApiOptions
{
    public const string SectionName = "ExternalApi";

    [Range(1, 10)]
    public int MaxAttempts { get; init; } = 3;

    [Range(1, 60)]
    public int BaseDelaySeconds { get; init; } = 2;

    [Range(1, 300)]
    public int TimeoutSeconds { get; init; } = 30;
}
