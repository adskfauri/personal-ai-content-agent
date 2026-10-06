using SocialAI.Worker.Data.Entities;

namespace SocialAI.Worker.Services;

public static class ActivityDeduplicator
{
    public static IReadOnlyCollection<ActivityItem> RemoveDuplicates(IEnumerable<ActivityItem> activities) =>
        activities
            .Where(x => !string.IsNullOrWhiteSpace(x.Source) && !string.IsNullOrWhiteSpace(x.SourceId))
            .GroupBy(x => $"{x.Source.Trim()}::{x.SourceId.Trim()}", StringComparer.OrdinalIgnoreCase)
            .Select(group => group.OrderByDescending(x => x.ActivityDate).First())
            .ToArray();
}
