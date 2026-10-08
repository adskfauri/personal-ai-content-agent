using System.Globalization;
using System.Net.Http.Json;
using Microsoft.Extensions.Options;
using SocialAI.Cloud.Domain;
using SocialAI.Cloud.Options;
using SocialAI.Cloud.Storage;

namespace SocialAI.Cloud.Services;

public sealed class CurationJobService(
    ICloudStore store,
    ActivitySanitizer sanitizer,
    IContentComposer composer,
    NotificationService notifications,
    IOptions<ContentAgentOptions> options,
    TimeProvider timeProvider,
    ILogger<CurationJobService> logger)
{
    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var activities = await store.GetUnprocessedActivitiesAsync(cancellationToken);
        if (activities.Count == 0)
        {
            return 0;
        }

        var groups = activities
            .GroupBy(x => string.IsNullOrWhiteSpace(x.Category) ? "Learning" : x.Category)
            .OrderByDescending(x => x.Count())
            .Take(options.Value.MaxDailyPosts)
            .ToArray();
        var slots = options.Value.PostSlots;
        var created = 0;
        for (var index = 0; index < groups.Length && index < slots.Length; index++)
        {
            var group = groups[index];
            var sanitized = group.Select(x => sanitizer.Sanitize($"{x.Title}\n{x.SanitizedContent}")).ToArray();
            if (sanitized.Any(x => x.Risk is RiskLevel.Sensitive or RiskLevel.Blocked))
            {
                logger.LogInformation("Sensitive activity group excluded. Category={Category}", group.Key);
                continue;
            }

            var content = await composer.ComposeAsync(
                sanitized.Select(x => x.SanitizedContent).ToArray(),
                "POST_GENERATION",
                null,
                cancellationToken);
            var now = timeProvider.GetUtcNow();
            var candidate = new ContentCandidate(
                Guid.NewGuid().ToString("N"),
                group.Key,
                content,
                ResolveSlotUtc(now, slots[index], options.Value.TimeZone),
                CandidateStatus.Pending,
                sanitized.Max(x => x.Risk),
                70,
                sanitized.Max(x => x.PrivacyScore),
                group.Select(x => x.Id).ToArray(),
                GenerationType.Original,
                [],
                now,
                now,
                CorrelationId: group.First().CorrelationId ?? Guid.NewGuid().ToString("N"));
            await store.UpsertCandidateAsync(candidate, cancellationToken);
            created++;
        }

        await store.MarkActivitiesProcessedAsync(activities.Select(x => x.Id), cancellationToken);
        if (created > 0)
        {
            await notifications.NotifyAsync(
                $"candidate-{DateOnly.FromDateTime(timeProvider.GetUtcNow().UtcDateTime):yyyyMMdd}",
                "게시 후보가 준비됐습니다",
                $"오늘 확인할 글 {created}개가 있습니다.",
                "/#today",
                cancellationToken);
        }

        return created;
    }

    private static DateTimeOffset ResolveSlotUtc(DateTimeOffset nowUtc, string slot, string timeZoneId)
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById(timeZoneId);
        var localNow = TimeZoneInfo.ConvertTime(nowUtc, zone);
        if (!TimeOnly.TryParseExact(slot, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var time))
        {
            throw new InvalidOperationException($"Invalid post slot '{slot}'.");
        }

        var localDateTime = localNow.Date.Add(time.ToTimeSpan());
        return new DateTimeOffset(localDateTime, zone.GetUtcOffset(localDateTime)).ToUniversalTime();
    }
}

public sealed class PublishJobService(
    ICloudStore store,
    IHttpClientFactory httpClientFactory,
    NotificationService notifications,
    IOptions<ContentAgentOptions> agentOptions,
    IOptions<ThreadsCloudOptions> threadsOptions,
    TimeProvider timeProvider,
    ILogger<PublishJobService> logger)
{
    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var approved = await store.GetCandidatesAsync(CandidateStatus.Approved, cancellationToken);
        var published = 0;
        foreach (var candidate in approved.Where(x => CandidateWorkflow.IsPublishEligible(x, now)))
        {
            var live = agentOptions.Value.PublishMode.Equals("LIVE", StringComparison.OrdinalIgnoreCase);
            if (!live && candidate.LastPublishResult == "DRY_RUN") continue;
            if (!await store.TryAcquirePublishAsync(candidate.Id, "Threads", cancellationToken))
            {
                continue;
            }

            try
            {
                var result = live
                    ? await PublishThreadsWithRetryAsync(candidate.Content, cancellationToken)
                    : "DRY_RUN";
                var updated = candidate with
                {
                    Status = live ? CandidateStatus.Published : CandidateStatus.Approved,
                    LastPublishResult = result,
                    UpdatedAtUtc = now
                };
                await store.UpsertCandidateAsync(updated, cancellationToken);
                if (!live)
                {
                    await store.ReleasePublishAsync(candidate.Id, "Threads", cancellationToken);
                    continue;
                }
                try
                {
                    await notifications.NotifyAsync($"published-{candidate.Id}", "Threads 게시 완료", candidate.Topic, "/#published", cancellationToken);
                }
                catch (Exception notificationError)
                {
                    logger.LogWarning(notificationError, "Publication succeeded but notification delivery failed. CandidateId={CandidateId}", candidate.Id);
                }
                published++;
            }
            catch (UncertainPublicationException)
            {
                // Retain the publication lock until an owner reconciles the remote result.
                await store.UpsertCandidateAsync(candidate with
                {
                    Status = CandidateStatus.Failed,
                    LastPublishResult = "UNCERTAIN: verify Threads before retrying",
                    UpdatedAtUtc = now
                }, CancellationToken.None);
            }
            catch (OperationCanceledException)
            {
                await store.ReleasePublishAsync(candidate.Id, "Threads", CancellationToken.None);
                throw;
            }
            catch (Exception exception)
            {
                await store.ReleasePublishAsync(candidate.Id, "Threads", cancellationToken);
                await store.UpsertCandidateAsync(candidate with
                {
                    Status = CandidateStatus.Failed,
                    LastPublishResult = exception.Message,
                    UpdatedAtUtc = now
                }, cancellationToken);
                await notifications.NotifyAsync(
                    $"publish-failed-{candidate.Id}-{now:yyyyMMddHHmm}",
                    "Threads 게시 실패",
                    candidate.Topic,
                    "/#failed",
                    cancellationToken);
                logger.LogError(exception, "Threads publication failed. CandidateId={CandidateId}", candidate.Id);
            }
        }

        return published;
    }

    private async Task<string> PublishThreadsWithRetryAsync(string text, CancellationToken cancellationToken)
    {
        const int maxAttempts = 3;
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return await PublishThreadsAsync(text, cancellationToken);
            }
            catch (HttpRequestException exception) when (attempt < maxAttempts && IsTransient(exception))
            {
                var delay = TimeSpan.FromSeconds(Math.Pow(2, attempt - 1));
                logger.LogWarning(
                    "Transient Threads error. Attempt={Attempt}, NextDelaySeconds={Delay}",
                    attempt,
                    delay.TotalSeconds);
                await Task.Delay(delay, cancellationToken);
            }
        }
    }

    private static bool IsTransient(HttpRequestException exception) =>
        exception.StatusCode is null or System.Net.HttpStatusCode.RequestTimeout or
            System.Net.HttpStatusCode.TooManyRequests or
            System.Net.HttpStatusCode.InternalServerError or
            System.Net.HttpStatusCode.BadGateway or
            System.Net.HttpStatusCode.ServiceUnavailable or
            System.Net.HttpStatusCode.GatewayTimeout;

    private async Task<string> PublishThreadsAsync(string text, CancellationToken cancellationToken)
    {
        var options = threadsOptions.Value;
        if (!options.Enabled || string.IsNullOrWhiteSpace(options.AccessToken))
        {
            throw new InvalidOperationException("Threads live publishing is not configured.");
        }

        var client = httpClientFactory.CreateClient("Threads");
        client.BaseAddress = new Uri(options.BaseUrl);
        using var containerBody = new FormUrlEncodedContent(new Dictionary<string, string>
        { ["media_type"] = "TEXT", ["text"] = text, ["access_token"] = options.AccessToken });
        using var containerResponse = await client.PostAsync(
            "me/threads", containerBody,
            cancellationToken);
        containerResponse.EnsureSuccessStatusCode();
        var container = await containerResponse.Content.ReadFromJsonAsync<ThreadsIdResponse>(cancellationToken);
        if (string.IsNullOrWhiteSpace(container?.Id))
        {
            throw new InvalidOperationException("Threads did not return a container id.");
        }

        try
        {
            using var publishBody = new FormUrlEncodedContent(new Dictionary<string, string>
            { ["creation_id"] = container.Id, ["access_token"] = options.AccessToken });
            using var publishResponse = await client.PostAsync("me/threads_publish", publishBody, cancellationToken);
            publishResponse.EnsureSuccessStatusCode();
            var result = await publishResponse.Content.ReadFromJsonAsync<ThreadsIdResponse>(cancellationToken);
            if (string.IsNullOrWhiteSpace(result?.Id)) throw new UncertainPublicationException();
            return result.Id;
        }
        catch (HttpRequestException exception) when (exception.StatusCode is null or System.Net.HttpStatusCode.RequestTimeout || (int)exception.StatusCode >= 500)
        { throw new UncertainPublicationException(); }
        catch (System.Text.Json.JsonException) { throw new UncertainPublicationException(); }
        catch (OperationCanceledException) { throw new UncertainPublicationException(); }
    }

    private sealed record ThreadsIdResponse(string Id);
    private sealed class UncertainPublicationException : Exception;
}
