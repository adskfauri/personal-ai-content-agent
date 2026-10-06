using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SocialAI.Worker.Data;
using SocialAI.Worker.Data.Entities;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Jobs;

public sealed class ContentGenerationJob(
    SocialAiDbContext dbContext,
    DailyContentCurator curator,
    TimeProvider timeProvider,
    ILogger<ContentGenerationJob> logger)
{
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var activities = await dbContext.Activities
            .Where(x => !x.Processed)
            .OrderBy(x => x.ActivityDate)
            .Take(300)
            .ToListAsync(cancellationToken);

        if (activities.Count == 0)
        {
            logger.LogInformation("Daily curation skipped because no unprocessed activities exist.");
            return;
        }

        var previousContents = await dbContext.Contents
            .Where(x => x.CreatedAt >= now.AddDays(-30))
            .OrderByDescending(x => x.CreatedAt)
            .Take(100)
            .ToListAsync(cancellationToken);

        logger.LogInformation("Daily curation started. ActivityCount={ActivityCount}", activities.Count);
        var curated = await curator.CurateAsync(activities, previousContents, cancellationToken);
        var existingHashes = await dbContext.Contents
            .Select(x => x.ContentHash)
            .ToHashSetAsync(cancellationToken);

        foreach (var candidate in curated)
        {
            var hash = ContentHashService.Compute(candidate.ThreadsText, candidate.XText);
            if (existingHashes.Contains(hash))
            {
                continue;
            }

            dbContext.Contents.Add(new ContentItem
            {
                Topic = candidate.Topic,
                Summary = candidate.Summary,
                ThreadsText = candidate.ThreadsText,
                XText = candidate.XText,
                Category = candidate.Category,
                ContentType = candidate.ContentType,
                Problem = candidate.Problem,
                Learning = candidate.Learning,
                Decision = candidate.Decision,
                SourceActivityIds = string.Join(",", candidate.SourceActivityIds),
                SourceReferences = JsonSerializer.Serialize(candidate.SourceReferences),
                Score = candidate.Score,
                TechnicalValue = candidate.TechnicalValue,
                ShareValue = candidate.ShareValue,
                MarketingValue = candidate.MarketingValue,
                Novelty = candidate.Novelty,
                PrivacyRisk = candidate.PrivacyRisk,
                ScheduledAt = candidate.ScheduledAt,
                Sequence = candidate.Sequence,
                Status = candidate.ScheduledAt.HasValue ? ContentStatus.Scheduled : ContentStatus.Ready,
                ContentHash = hash,
                CreatedAt = now
            });
            existingHashes.Add(hash);
        }

        activities.ForEach(x => x.Processed = true);
        await dbContext.SaveChangesAsync(cancellationToken);
        logger.LogInformation(
            "Daily curation completed. ActivityCount={ActivityCount}, CuratedCount={CuratedCount}",
            activities.Count,
            curated.Count);
    }
}
