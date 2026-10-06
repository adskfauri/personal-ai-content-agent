using Microsoft.EntityFrameworkCore;
using SocialAI.Worker.Data;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Activities;

public sealed class ActivityCollectorService(
    IEnumerable<IActivityCollector> collectors,
    SocialAiDbContext dbContext,
    ILogger<ActivityCollectorService> logger)
{
    public async Task<int> CollectAndSaveAsync(DateTime from, DateTime to, CancellationToken cancellationToken)
    {
        var collected = new List<Data.Entities.ActivityItem>();

        foreach (var collector in collectors)
        {
            collected.AddRange(await collector.CollectAsync(from, to, cancellationToken));
        }

        var unique = ActivityDeduplicator.RemoveDuplicates(collected);
        if (unique.Count == 0)
        {
            logger.LogInformation("Activity collection completed with no new candidates.");
            return 0;
        }

        var keys = unique.Select(x => x.SourceId).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        var existing = await dbContext.Activities
            .Where(x => keys.Contains(x.SourceId))
            .Select(x => new { x.Source, x.SourceId })
            .ToListAsync(cancellationToken);
        var existingKeys = existing
            .Select(x => $"{x.Source}::{x.SourceId}")
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var newActivities = unique
            .Where(x => !existingKeys.Contains($"{x.Source}::{x.SourceId}"))
            .ToArray();

        dbContext.Activities.AddRange(newActivities);
        await dbContext.SaveChangesAsync(cancellationToken);

        logger.LogInformation(
            "Activity collection completed. Collected={CollectedCount}, Saved={SavedCount}",
            collected.Count,
            newActivities.Length);
        return newActivities.Length;
    }
}
