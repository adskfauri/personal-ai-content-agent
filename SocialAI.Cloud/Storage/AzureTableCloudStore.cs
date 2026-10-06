using System.Text.Json;
using System.Globalization;
using Azure;
using Azure.Data.Tables;
using Azure.Identity;
using Microsoft.Extensions.Options;
using SocialAI.Cloud.Domain;
using SocialAI.Cloud.Options;

namespace SocialAI.Cloud.Storage;

public sealed class AzureTableCloudStore : ICloudStore
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly TableClient _activities;
    private readonly TableClient _candidates;
    private readonly TableClient _approvals;
    private readonly TableClient _subscriptions;
    private readonly TableClient _events;
    private readonly TableClient _usage;

    public AzureTableCloudStore(IOptions<StorageOptions> options)
    {
        var value = options.Value;
        TableServiceClient serviceClient;
        if (!string.IsNullOrWhiteSpace(value.ConnectionString))
        {
            serviceClient = new TableServiceClient(value.ConnectionString);
        }
        else
        {
            if (!Uri.TryCreate(value.TableEndpoint, UriKind.Absolute, out var endpoint))
            {
                throw new InvalidOperationException("Storage:TableEndpoint is required for Azure storage mode.");
            }

            serviceClient = new TableServiceClient(endpoint, new DefaultAzureCredential());
        }

        _activities = serviceClient.GetTableClient("Activities");
        _candidates = serviceClient.GetTableClient("ContentCandidates");
        _approvals = serviceClient.GetTableClient("ApprovalHistory");
        _subscriptions = serviceClient.GetTableClient("PushSubscriptions");
        _events = serviceClient.GetTableClient("SystemEvents");
        _usage = serviceClient.GetTableClient("AiUsage");
    }

    public async Task InitializeAsync(CancellationToken cancellationToken)
    {
        await Task.WhenAll(
            _activities.CreateIfNotExistsAsync(cancellationToken),
            _candidates.CreateIfNotExistsAsync(cancellationToken),
            _approvals.CreateIfNotExistsAsync(cancellationToken),
            _subscriptions.CreateIfNotExistsAsync(cancellationToken),
            _events.CreateIfNotExistsAsync(cancellationToken),
            _usage.CreateIfNotExistsAsync(cancellationToken));
    }

    public async Task<bool> AddActivityAsync(ActivityRecord activity, CancellationToken cancellationToken)
    {
        try
        {
            await _activities.AddEntityAsync(ToActivityEntity(activity), cancellationToken);
            return true;
        }
        catch (RequestFailedException exception) when (exception.Status == 409)
        {
            return false;
        }
    }

    public async Task<IReadOnlyCollection<ActivityRecord>> GetUnprocessedActivitiesAsync(
        CancellationToken cancellationToken)
    {
        var result = new List<ActivityRecord>();
        await foreach (var entity in _activities.QueryAsync<TableEntity>(
                           "PartitionKey eq 'ACTIVITY' and Processed eq false",
                           cancellationToken: cancellationToken))
        {
            result.Add(FromActivityEntity(entity));
        }

        return result.OrderBy(x => x.CreatedAtUtc).ToArray();
    }

    public async Task MarkActivitiesProcessedAsync(IEnumerable<string> ids, CancellationToken cancellationToken)
    {
        foreach (var id in ids)
        {
            var response = await _activities.GetEntityIfExistsAsync<TableEntity>(
                "ACTIVITY",
                id,
                cancellationToken: cancellationToken);
            if (!response.HasValue || response.Value is not { } entity)
            {
                continue;
            }

            entity["Processed"] = true;
            await _activities.UpdateEntityAsync(entity, entity.ETag, TableUpdateMode.Merge, cancellationToken);
        }
    }

    public Task UpsertCandidateAsync(ContentCandidate candidate, CancellationToken cancellationToken) =>
        _candidates.UpsertEntityAsync(ToCandidateEntity(candidate), TableUpdateMode.Replace, cancellationToken);

    public async Task<ContentCandidate?> GetCandidateAsync(string id, CancellationToken cancellationToken)
    {
        var response = await _candidates.GetEntityIfExistsAsync<TableEntity>(
            "CANDIDATE",
            id,
            cancellationToken: cancellationToken);
        return response.HasValue && response.Value is { } entity
            ? FromCandidateEntity(entity)
            : null;
    }

    public async Task<IReadOnlyCollection<ContentCandidate>> GetCandidatesAsync(
        CandidateStatus? status,
        CancellationToken cancellationToken)
    {
        var filter = status.HasValue
            ? $"PartitionKey eq 'CANDIDATE' and Status eq '{status.Value}'"
            : "PartitionKey eq 'CANDIDATE'";
        var result = new List<ContentCandidate>();
        await foreach (var entity in _candidates.QueryAsync<TableEntity>(filter, cancellationToken: cancellationToken))
        {
            result.Add(FromCandidateEntity(entity));
        }

        return result.OrderBy(x => x.ScheduledAtUtc).ToArray();
    }

    public Task AddApprovalHistoryAsync(ApprovalHistoryRecord history, CancellationToken cancellationToken) =>
        _approvals.AddEntityAsync(new TableEntity("APPROVAL", history.Id)
        {
            ["CandidateId"] = history.CandidateId,
            ["PreviousStatus"] = history.PreviousStatus.ToString(),
            ["NewStatus"] = history.NewStatus.ToString(),
            ["Channel"] = history.Channel,
            ["Actor"] = history.Actor,
            ["CreatedAtUtc"] = history.CreatedAtUtc
        }, cancellationToken);

    public Task SavePushSubscriptionAsync(PushSubscriptionRecord subscription, CancellationToken cancellationToken) =>
        _subscriptions.UpsertEntityAsync(new TableEntity("PUSH", subscription.Id)
        {
            ["Endpoint"] = subscription.Endpoint,
            ["P256Dh"] = subscription.P256Dh,
            ["Auth"] = subscription.Auth,
            ["CreatedAtUtc"] = subscription.CreatedAtUtc
        }, TableUpdateMode.Replace, cancellationToken);

    public async Task<IReadOnlyCollection<PushSubscriptionRecord>> GetPushSubscriptionsAsync(
        CancellationToken cancellationToken)
    {
        var result = new List<PushSubscriptionRecord>();
        await foreach (var entity in _subscriptions.QueryAsync<TableEntity>(
                           "PartitionKey eq 'PUSH'",
                           cancellationToken: cancellationToken))
        {
            result.Add(new PushSubscriptionRecord(
                entity.RowKey,
                GetString(entity, "Endpoint"),
                GetString(entity, "P256Dh"),
                GetString(entity, "Auth"),
                GetDateTimeOffset(entity, "CreatedAtUtc")));
        }

        return result;
    }

    public Task<bool> TryRecordNotificationAsync(string eventId, CancellationToken cancellationToken) =>
        TryAddEventAsync("NOTIFICATION", eventId, cancellationToken);

    public Task<bool> TryAcquirePublishAsync(string candidateId, string provider, CancellationToken cancellationToken) =>
        TryAddEventAsync("PUBLISH", $"{provider}-{candidateId}", cancellationToken);

    public async Task ReleasePublishAsync(string candidateId, string provider, CancellationToken cancellationToken)
    {
        try
        {
            await _events.DeleteEntityAsync(
                "PUBLISH",
                $"{provider}-{candidateId}",
                ETag.All,
                cancellationToken);
        }
        catch (RequestFailedException exception) when (exception.Status == 404)
        {
            // The lock has already been released.
        }
    }

    public Task AddUsageAsync(UsageRecord usage, CancellationToken cancellationToken) =>
        _usage.AddEntityAsync(new TableEntity(usage.Date.ToString("yyyyMMdd", CultureInfo.InvariantCulture), usage.Id)
        {
            ["Provider"] = usage.Provider,
            ["Model"] = usage.Model,
            ["PromptTokens"] = usage.PromptTokens,
            ["CompletionTokens"] = usage.CompletionTokens,
            ["EstimatedCost"] = Convert.ToDouble(usage.EstimatedCost),
            ["Purpose"] = usage.Purpose,
            ["CreatedAtUtc"] = usage.CreatedAtUtc
        }, cancellationToken);

    private async Task<bool> TryAddEventAsync(
        string partitionKey,
        string rowKey,
        CancellationToken cancellationToken)
    {
        try
        {
            await _events.AddEntityAsync(new TableEntity(partitionKey, rowKey)
            {
                ["CreatedAtUtc"] = DateTimeOffset.UtcNow
            }, cancellationToken);
            return true;
        }
        catch (RequestFailedException exception) when (exception.Status == 409)
        {
            return false;
        }
    }

    private static TableEntity ToActivityEntity(ActivityRecord activity) => new("ACTIVITY", activity.Id)
    {
        ["SourceType"] = activity.SourceType,
        ["SourceId"] = activity.SourceId,
        ["CreatedAtUtc"] = activity.CreatedAtUtc,
        ["Title"] = activity.Title,
        ["SanitizedContent"] = activity.SanitizedContent,
        ["Category"] = activity.Category,
        ["ContentHash"] = activity.ContentHash,
        ["SyncedAtUtc"] = activity.SyncedAtUtc,
        ["Processed"] = activity.Processed,
        ["RawContentLocation"] = activity.RawContentLocation ?? string.Empty,
        ["CorrelationId"] = activity.CorrelationId ?? string.Empty
    };

    private static ActivityRecord FromActivityEntity(TableEntity entity) => new(
        entity.RowKey,
        GetString(entity, "SourceType"),
        GetString(entity, "SourceId"),
        GetDateTimeOffset(entity, "CreatedAtUtc"),
        GetString(entity, "Title"),
        GetString(entity, "SanitizedContent"),
        GetString(entity, "Category"),
        GetString(entity, "ContentHash"),
        GetDateTimeOffset(entity, "SyncedAtUtc"),
        GetBoolean(entity, "Processed"),
        GetNullableString(entity, "RawContentLocation"),
        GetNullableString(entity, "CorrelationId"));

    private static TableEntity ToCandidateEntity(ContentCandidate candidate) => new("CANDIDATE", candidate.Id)
    {
        ["Topic"] = candidate.Topic,
        ["Content"] = candidate.Content,
        ["ScheduledAtUtc"] = candidate.ScheduledAtUtc,
        ["Status"] = candidate.Status.ToString(),
        ["Risk"] = candidate.Risk.ToString(),
        ["ContentScore"] = candidate.ContentScore,
        ["PrivacyScore"] = candidate.PrivacyScore,
        ["SourceActivityIds"] = JsonSerializer.Serialize(candidate.SourceActivityIds, JsonOptions),
        ["GenerationType"] = candidate.GenerationType.ToString(),
        ["ParentCandidateIds"] = JsonSerializer.Serialize(candidate.ParentCandidateIds, JsonOptions),
        ["CreatedAtUtc"] = candidate.CreatedAtUtc,
        ["UpdatedAtUtc"] = candidate.UpdatedAtUtc,
        ["PromptOption"] = candidate.PromptOption ?? string.Empty,
        ["LastPublishResult"] = candidate.LastPublishResult ?? string.Empty,
        ["CorrelationId"] = candidate.CorrelationId ?? string.Empty
    };

    private static ContentCandidate FromCandidateEntity(TableEntity entity) => new(
        entity.RowKey,
        GetString(entity, "Topic"),
        GetString(entity, "Content"),
        GetDateTimeOffset(entity, "ScheduledAtUtc"),
        Enum.Parse<CandidateStatus>(GetString(entity, "Status"), true),
        Enum.Parse<RiskLevel>(GetString(entity, "Risk"), true),
        GetInt32(entity, "ContentScore"),
        GetInt32(entity, "PrivacyScore"),
        DeserializeList(GetString(entity, "SourceActivityIds")),
        Enum.Parse<GenerationType>(GetString(entity, "GenerationType"), true),
        DeserializeList(GetString(entity, "ParentCandidateIds")),
        GetDateTimeOffset(entity, "CreatedAtUtc"),
        GetDateTimeOffset(entity, "UpdatedAtUtc"),
        GetNullableString(entity, "PromptOption"),
        GetNullableString(entity, "LastPublishResult"),
        GetNullableString(entity, "CorrelationId"));

    private static string[] DeserializeList(string value) =>
        JsonSerializer.Deserialize<string[]>(value, JsonOptions) ?? [];

    private static string GetString(TableEntity entity, string key) =>
        entity.TryGetValue(key, out var value)
            ? Convert.ToString(value, CultureInfo.InvariantCulture) ?? string.Empty
            : string.Empty;

    private static string? GetNullableString(TableEntity entity, string key)
    {
        var value = GetString(entity, key);
        return string.IsNullOrWhiteSpace(value) ? null : value;
    }

    private static int GetInt32(TableEntity entity, string key) =>
        entity.TryGetValue(key, out var value) ? Convert.ToInt32(value, CultureInfo.InvariantCulture) : 0;

    private static bool GetBoolean(TableEntity entity, string key) =>
        entity.TryGetValue(key, out var value) && Convert.ToBoolean(value, CultureInfo.InvariantCulture);

    private static DateTimeOffset GetDateTimeOffset(TableEntity entity, string key) =>
        entity.TryGetValue(key, out var value) && value is DateTimeOffset dateTimeOffset
            ? dateTimeOffset
            : DateTimeOffset.MinValue;
}
