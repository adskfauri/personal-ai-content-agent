using SocialAI.Cloud.Domain;

namespace SocialAI.Cloud.Storage;

public interface ICloudStore
{
    Task InitializeAsync(CancellationToken cancellationToken);
    Task<bool> AddActivityAsync(ActivityRecord activity, CancellationToken cancellationToken);
    Task<IReadOnlyCollection<ActivityRecord>> GetUnprocessedActivitiesAsync(CancellationToken cancellationToken);
    Task MarkActivitiesProcessedAsync(IEnumerable<string> ids, CancellationToken cancellationToken);
    Task UpsertCandidateAsync(ContentCandidate candidate, CancellationToken cancellationToken);
    Task<ContentCandidate?> GetCandidateAsync(string id, CancellationToken cancellationToken);
    Task<IReadOnlyCollection<ContentCandidate>> GetCandidatesAsync(CandidateStatus? status, CancellationToken cancellationToken);
    Task AddApprovalHistoryAsync(ApprovalHistoryRecord history, CancellationToken cancellationToken);
    Task SavePushSubscriptionAsync(PushSubscriptionRecord subscription, CancellationToken cancellationToken);
    Task<IReadOnlyCollection<PushSubscriptionRecord>> GetPushSubscriptionsAsync(CancellationToken cancellationToken);
    Task<bool> TryRecordNotificationAsync(string eventId, CancellationToken cancellationToken);
    Task<bool> TryAcquirePublishAsync(string candidateId, string provider, CancellationToken cancellationToken);
    Task ReleasePublishAsync(string candidateId, string provider, CancellationToken cancellationToken);
    Task AddUsageAsync(UsageRecord usage, CancellationToken cancellationToken);
}
