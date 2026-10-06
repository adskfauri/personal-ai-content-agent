namespace SocialAI.Worker.AI.Models;

public sealed class ContentAnalysisResult
{
    public string Topic { get; init; } = string.Empty;
    public string Summary { get; init; } = string.Empty;
    public string ThreadsContent { get; init; } = string.Empty;
    public string XContent { get; init; } = string.Empty;
    public int Score { get; init; }
    public string Category { get; init; } = string.Empty;
    public string ContentType { get; init; } = string.Empty;
    public string Problem { get; init; } = string.Empty;
    public string Learning { get; init; } = string.Empty;
    public string Decision { get; init; } = string.Empty;
    public int TechnicalValue { get; init; }
    public int ShareValue { get; init; }
    public int MarketingValue { get; init; }
    public int Novelty { get; init; }
    public int PrivacyRisk { get; init; }
    public List<string> SourceReferences { get; init; } = [];
}
