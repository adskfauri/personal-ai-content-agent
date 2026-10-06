using System.Collections.Concurrent;
using SocialAI.Cloud.Domain;

namespace SocialAI.Cloud.Storage;

public sealed class InMemoryCloudStore : ICloudStore
{
    private readonly ConcurrentDictionary<string, ActivityRecord> _activities = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, ContentCandidate> _candidates = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, PushSubscriptionRecord> _subscriptions = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, byte> _notifications = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, byte> _publishLocks = new(StringComparer.Ordinal);

    public Task InitializeAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public Task<bool> AddActivityAsync(ActivityRecord activity, CancellationToken cancellationToken) =>
        Task.FromResult(_activities.TryAdd(activity.Id, activity));

    public Task<IReadOnlyCollection<ActivityRecord>> GetUnprocessedActivitiesAsync(CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyCollection<ActivityRecord>>(
            _activities.Values.Where(x => !x.Processed).OrderBy(x => x.CreatedAtUtc).ToArray());

    public Task MarkActivitiesProcessedAsync(IEnumerable<string> ids, CancellationToken cancellationToken)
    {
        foreach (var id in ids)
        {
            if (_activities.TryGetValue(id, out var activity))
            {
                _activities[id] = activity with { Processed = true };
            }
        }

        return Task.CompletedTask;
    }

    public Task UpsertCandidateAsync(ContentCandidate candidate, CancellationToken cancellationToken)
    {
        _candidates[candidate.Id] = candidate;
        return Task.CompletedTask;
    }

    public Task<ContentCandidate?> GetCandidateAsync(string id, CancellationToken cancellationToken)
    {
        _candidates.TryGetValue(id, out var candidate);
        return Task.FromResult(candidate);
    }

    public Task<IReadOnlyCollection<ContentCandidate>> GetCandidatesAsync(
        CandidateStatus? status,
        CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyCollection<ContentCandidate>>(_candidates.Values
            .Where(x => !status.HasValue || x.Status == status.Value)
            .OrderBy(x => x.ScheduledAtUtc)
            .ToArray());

    public Task AddApprovalHistoryAsync(ApprovalHistoryRecord history, CancellationToken cancellationToken) =>
        Task.CompletedTask;

    public Task SavePushSubscriptionAsync(PushSubscriptionRecord subscription, CancellationToken cancellationToken)
    {
        _subscriptions[subscription.Id] = subscription;
        return Task.CompletedTask;
    }

    public Task<IReadOnlyCollection<PushSubscriptionRecord>> GetPushSubscriptionsAsync(CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyCollection<PushSubscriptionRecord>>(_subscriptions.Values.ToArray());

    public Task<bool> TryRecordNotificationAsync(string eventId, CancellationToken cancellationToken) =>
        Task.FromResult(_notifications.TryAdd(eventId, 0));

    public Task<bool> TryAcquirePublishAsync(string candidateId, string provider, CancellationToken cancellationToken) =>
        Task.FromResult(_publishLocks.TryAdd($"{provider}:{candidateId}", 0));

    public Task ReleasePublishAsync(string candidateId, string provider, CancellationToken cancellationToken)
    {
        _publishLocks.TryRemove($"{provider}:{candidateId}", out _);
        return Task.CompletedTask;
    }

    public Task AddUsageAsync(UsageRecord usage, CancellationToken cancellationToken) => Task.CompletedTask;
}
