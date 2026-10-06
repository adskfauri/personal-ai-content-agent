using SocialAI.Worker.AI.Models;
using SocialAI.Worker.Data.Entities;

namespace SocialAI.Worker.AI;

public interface IContentAnalyzer
{
    Task<ContentAnalysisResult> AnalyzeAsync(
        IReadOnlyCollection<ActivityItem> activities,
        CancellationToken cancellationToken);
}
