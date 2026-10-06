using System.ComponentModel.DataAnnotations;

namespace SocialAI.Worker.Options;

public sealed class AiOptions
{
    public const string SectionName = "AI";

    [Required]
    public string Mode { get; init; } = "Cloud";

    [Required, Url]
    public string Endpoint { get; init; } = string.Empty;

    public string ApiKey { get; init; } = string.Empty;

    public string Model { get; init; } = string.Empty;

    [Range(0, 100)]
    public int MinimumScore { get; init; } = 60;

    public int MinimumTechnicalValue { get; init; } = 50;
}
