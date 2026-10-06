using Microsoft.Extensions.Options;
using SocialAI.Worker.Jobs;
using SocialAI.Worker.Options;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Workers;

public sealed class SocialAiWorker(
    IServiceScopeFactory scopeFactory,
    IOptionsMonitor<SocialPostingOptions> optionsMonitor,
    DailyExecutionRegistry executionRegistry,
    TimeProvider timeProvider,
    ILogger<SocialAiWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        logger.LogInformation("SocialAI worker started.");

        while (!stoppingToken.IsCancellationRequested)
        {
            var options = optionsMonitor.CurrentValue;
            if (options.Enabled)
            {
                var timeZone = TimeZoneInfo.FindSystemTimeZoneById(options.Timezone);
                var now = timeProvider.GetUtcNow();
                await RunDueJobsAsync(now, timeZone, options, stoppingToken);
            }

            await Task.Delay(TimeSpan.FromSeconds(options.PollingSeconds), timeProvider, stoppingToken);
        }
    }

    private async Task RunDueJobsAsync(
        DateTimeOffset now,
        TimeZoneInfo timeZone,
        SocialPostingOptions options,
        CancellationToken cancellationToken)
    {
        await RunIfDueAsync("ActivityCollect", options.ActivityCollectTime, now, timeZone, async scope =>
            await scope.ServiceProvider.GetRequiredService<ActivityCollectJob>().RunAsync(cancellationToken));
        await RunIfDueAsync("DailyCuration", options.CurationTime, now, timeZone, async scope =>
            await scope.ServiceProvider.GetRequiredService<ContentGenerationJob>().RunAsync(cancellationToken));

        if (options.ThreadsEnabled)
        {
            for (var index = 0; index < options.ThreadsPostTimes.Length; index++)
            {
                var sequence = index + 1;
                var slot = options.ThreadsPostTimes[index];
                await RunIfDueAsync($"ThreadsPublish:{sequence}", slot, now, timeZone, async scope =>
                    await scope.ServiceProvider.GetRequiredService<SocialPublishJob>()
                        .RunAsync("Threads", sequence, now, cancellationToken));
            }
        }

        if (options.XEnabled)
        {
            for (var index = 0; index < options.XPostTimes.Length; index++)
            {
                var sequence = index + 1;
                var slot = options.XPostTimes[index];
                await RunIfDueAsync($"XPublish:{sequence}", slot, now, timeZone, async scope =>
                    await scope.ServiceProvider.GetRequiredService<SocialPublishJob>()
                        .RunAsync("X", sequence, now, cancellationToken));
            }
        }
    }

    private async Task RunIfDueAsync(
        string jobName,
        string configuredTime,
        DateTimeOffset now,
        TimeZoneInfo timeZone,
        Func<IServiceScope, Task> action)
    {
        var localDate = ScheduleEvaluator.GetLocalDate(now, timeZone);
        if (!ScheduleEvaluator.IsDue(now, timeZone, configuredTime) || !executionRegistry.TryStart(jobName, localDate))
        {
            return;
        }

        try
        {
            using var scope = scopeFactory.CreateScope();
            await action(scope);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Scheduled job {JobName} failed.", jobName);
        }
    }
}
