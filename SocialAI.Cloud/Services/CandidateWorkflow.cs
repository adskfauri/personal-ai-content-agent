using SocialAI.Cloud.Domain;

namespace SocialAI.Cloud.Services;

public static class CandidateWorkflow
{
    public static bool CanTransition(CandidateStatus from, CandidateStatus to) => (from, to) switch
    {
        (CandidateStatus.Draft, CandidateStatus.Pending) => true,
        (CandidateStatus.Pending, CandidateStatus.Approved) => true,
        (CandidateStatus.Pending, CandidateStatus.Rejected) => true,
        (CandidateStatus.Pending, CandidateStatus.Pending) => true,
        (CandidateStatus.Approved, CandidateStatus.Pending) => true,
        (CandidateStatus.Approved, CandidateStatus.Published) => true,
        (CandidateStatus.Approved, CandidateStatus.Failed) => true,
        (CandidateStatus.Failed, CandidateStatus.Approved) => true,
        _ => false
    };

    public static bool IsPublishEligible(ContentCandidate candidate, DateTimeOffset nowUtc) =>
        candidate.Status == CandidateStatus.Approved &&
        candidate.Risk is RiskLevel.Safe or RiskLevel.Review &&
        candidate.ScheduledAtUtc <= nowUtc;
}
