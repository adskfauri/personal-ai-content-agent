using SocialAI.Worker.AI.Models;
using SocialAI.Worker.Data.Entities;

namespace SocialAI.Worker.AI;

// BETA placeholder. Register this implementation only after a local model contract,
// privacy boundary, and failure fallback have been explicitly designed and tested.
public sealed class LocalHybridContentAnalyzer : IContentAnalyzer
{
    public Task<ContentAnalysisResult> AnalyzeAsync(
        IReadOnlyCollection<ActivityItem> activities,
        CancellationToken cancellationToken) =>
        throw new NotSupportedException("AI Mode 'LocalHybrid' is a planned BETA feature and is not implemented.");
}
