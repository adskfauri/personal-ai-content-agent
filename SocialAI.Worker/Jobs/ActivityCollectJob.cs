using SocialAI.Worker.Activities;

namespace SocialAI.Worker.Jobs;

public sealed class ActivityCollectJob(
    ActivityCollectorService collectorService,
    TimeProvider timeProvider,
    ILogger<ActivityCollectJob> logger)
{
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var to = timeProvider.GetUtcNow().UtcDateTime;
        var from = to.AddDays(-1);
        logger.LogInformation("Activity collection job started. From={From}, To={To}", from, to);
        var saved = await collectorService.CollectAndSaveAsync(from, to, cancellationToken);
        logger.LogInformation("Activity collection job completed. SavedCount={SavedCount}", saved);
    }
}
