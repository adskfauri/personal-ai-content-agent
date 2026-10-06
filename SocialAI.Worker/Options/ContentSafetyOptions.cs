using System.ComponentModel.DataAnnotations;

namespace SocialAI.Worker.Options;

public sealed class ContentSafetyOptions
{
    public const string SectionName = "ContentSafety";

    [Range(1, 1000)]
    public int MinimumLength { get; init; } = 20;

    [Range(0, 100)]
    public int PrivacyRiskThreshold { get; init; } = 40;

    [Range(0, 100)]
    public int MinimumTechnicalValue { get; init; } = 50;

    [Range(0, 100)]
    public int MinimumShareValue { get; init; } = 50;

    public string[] BlockedTerms { get; init; } = [];
}
