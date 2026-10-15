using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Data;
using SocialAI.Worker.Data.Entities;
using SocialAI.Worker.Options;
using SocialAI.Worker.Publishing;
using SocialAI.Worker.Publishing.Models;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Jobs;

public sealed class SocialPublishJob(
    SocialAiDbContext dbContext,
    IEnumerable<ISocialPublisher> publishers,
    ContentSafetyValidator safetyValidator,
    IOptions<SocialPostingOptions> postingOptions,
    IOptions<ThreadsOptions> threadsOptions,
    IOptions<XOptions> xOptions,
    DryRunWriter dryRunWriter,
    TimeProvider timeProvider,
    ILogger<SocialPublishJob> logger)
{
    public async Task RunAsync(
        string platform,
        int? sequence = null,
        DateTimeOffset? now = null,
        CancellationToken cancellationToken = default)
    {
        var publisher = publishers.SingleOrDefault(x => string.Equals(x.Platform, platform, StringComparison.OrdinalIgnoreCase));
        if (publisher is null)
        {
            throw new InvalidOperationException($"No publisher is registered for platform '{platform}'.");
        }

        var executionTime = now ?? timeProvider.GetUtcNow();
        var query = dbContext.Contents
            .Include(x => x.PublishLogs)
            .Where(x => x.Status == ContentStatus.Ready ||
                        x.Status == ContentStatus.Scheduled ||
                        x.Status == ContentStatus.PartialFailed ||
                        x.Status == ContentStatus.Failed)
            .Where(x => !x.PublishLogs.Any(log =>
                log.Platform == platform &&
                (log.Status == PublishStatus.Success || log.Status == PublishStatus.DryRun || log.Status == PublishStatus.Uncertain)));

        if (sequence.HasValue)
        {
            query = query.Where(x => x.Sequence == sequence.Value);
        }

        var content = await query
            .Where(x => !x.ScheduledAt.HasValue || x.ScheduledAt <= executionTime)
            .OrderBy(x => x.Sequence)
            .ThenBy(x => x.CreatedAt)
            .FirstOrDefaultAsync(cancellationToken);

        if (content is null)
        {
            logger.LogInformation(
                "{Platform} publication skipped because no queued content exists. Sequence={Sequence}",
                platform,
                sequence);
            return;
        }

        var previousStatus = content.Status;
        var claimed = await query.Where(x => x.Id == content.Id)
            .ExecuteUpdateAsync(update => update.SetProperty(x => x.Status, ContentStatus.Processing), cancellationToken);
        if (claimed != 1) return;
        content.Status = ContentStatus.Processing;
        dbContext.Entry(content).Property(x => x.Status).OriginalValue = ContentStatus.Processing;

        var text = string.Equals(platform, "Threads", StringComparison.OrdinalIgnoreCase)
            ? content.ThreadsText
            : content.XText;
        var maximumLength = string.Equals(platform, "Threads", StringComparison.OrdinalIgnoreCase)
            ? threadsOptions.Value.MaxContentLength
            : xOptions.Value.MaxContentLength;
        var validation = safetyValidator.Validate(text, maximumLength);
        var isDryRun = postingOptions.Value.DryRun;
        PublishResult result;
        PublishStatus status;

        if (!validation.IsValid)
        {
            result = PublishResult.Failed(null, string.Join(" | ", validation.Errors), 0);
            status = PublishStatus.Failed;
        }
        else if (isDryRun)
        {
            var path = await dryRunWriter.WriteAsync(content, platform, cancellationToken);
            result = PublishResult.Succeeded($"DRYRUN:{path}", 0, 0);
            status = PublishStatus.DryRun;
            logger.LogInformation(
                "{Platform} DryRun written. ContentId={ContentId}, Path={Path}",
                platform,
                content.Id,
                path);
        }
        else
        {
            logger.LogInformation("{Platform} publication started. ContentId={ContentId}", platform, content.Id);
            result = await publisher.PublishAsync(text, cancellationToken);
            status = result.Success ? PublishStatus.Success : result.Uncertain ? PublishStatus.Uncertain : PublishStatus.Failed;
        }

        dbContext.PublishLogs.Add(new PublishLog
        {
            ContentId = content.Id,
            Platform = platform,
            RemotePostId = result.RemotePostId,
            Status = status,
            HttpStatusCode = result.HttpStatusCode,
            ErrorMessage = result.ErrorMessage,
            RetryCount = result.RetryCount,
            PublishedAt = result.Success && !isDryRun ? timeProvider.GetUtcNow() : null,
            RegisteredAt = timeProvider.GetUtcNow()
        });

        if (!isDryRun)
        {
            UpdateContentStatus(content, platform, result.Success);
        }
        else content.Status = previousStatus;

        await dbContext.SaveChangesAsync(cancellationToken);

        if (!isDryRun && result.Success)
        {
            logger.LogInformation(
                "{Platform} publication succeeded. ContentId={ContentId}, RemotePostId={RemotePostId}, RetryCount={RetryCount}",
                platform,
                content.Id,
                result.RemotePostId,
                result.RetryCount);
        }
        else if (!isDryRun && !result.Success)
        {
            logger.LogError(
                "{Platform} publication failed. ContentId={ContentId}, HttpStatusCode={HttpStatusCode}, RetryCount={RetryCount}, Error={Error}",
                platform,
                content.Id,
                result.HttpStatusCode,
                result.RetryCount,
                result.ErrorMessage);
        }
    }

    private void UpdateContentStatus(ContentItem content, string currentPlatform, bool currentSucceeded)
    {
        var enabledPlatforms = new List<string>();
        if (postingOptions.Value.ThreadsEnabled)
        {
            enabledPlatforms.Add("Threads");
        }

        if (postingOptions.Value.XEnabled)
        {
            enabledPlatforms.Add("X");
        }

        var successfulPlatforms = content.PublishLogs
            .Where(x => x.Status == PublishStatus.Success)
            .Select(x => x.Platform)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (currentSucceeded)
        {
            successfulPlatforms.Add(currentPlatform);
        }

        content.Status = enabledPlatforms.Count > 0 && enabledPlatforms.All(successfulPlatforms.Contains)
            ? ContentStatus.Published
            : successfulPlatforms.Count > 0
                ? ContentStatus.PartialFailed
                : ContentStatus.Failed;
    }
}
