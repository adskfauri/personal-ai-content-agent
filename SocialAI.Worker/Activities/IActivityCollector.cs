using SocialAI.Worker.Data.Entities;

namespace SocialAI.Worker.Activities;

public interface IActivityCollector
{
    Task<IReadOnlyCollection<ActivityItem>> CollectAsync(
        DateTime fromUtc,
        DateTime toUtc,
        CancellationToken cancellationToken);
}
