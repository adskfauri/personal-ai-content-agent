using SocialAI.Cloud.Domain;
using SocialAI.Cloud.Services;

namespace SocialAI.Cloud.Tests;

public sealed class CandidateWorkflowTests
{
    [Theory]
    [InlineData(CandidateStatus.Pending, false)]
    [InlineData(CandidateStatus.Rejected, false)]
    [InlineData(CandidateStatus.Approved, true)]
    [InlineData(CandidateStatus.Published, false)]
    [InlineData(CandidateStatus.Failed, false)]
    public void OnlyApprovedDueCandidateCanPublish(CandidateStatus status, bool expected)
    {
        var now = DateTimeOffset.UtcNow;
        var candidate = CreateCandidate(status, now.AddMinutes(-1));

        Assert.Equal(expected, CandidateWorkflow.IsPublishEligible(candidate, now));
    }

    [Fact]
    public void FutureApprovedCandidateCannotPublishEarly()
    {
        var now = DateTimeOffset.UtcNow;

        Assert.False(CandidateWorkflow.IsPublishEligible(CreateCandidate(
            CandidateStatus.Approved,
            now.AddMinutes(1)), now));
    }

    [Fact]
    public void ApprovalTransitionsAreFailClosed()
    {
        Assert.True(CandidateWorkflow.CanTransition(CandidateStatus.Pending, CandidateStatus.Approved));
        Assert.True(CandidateWorkflow.CanTransition(CandidateStatus.Pending, CandidateStatus.Rejected));
        Assert.False(CandidateWorkflow.CanTransition(CandidateStatus.Rejected, CandidateStatus.Approved));
        Assert.False(CandidateWorkflow.CanTransition(CandidateStatus.Published, CandidateStatus.Pending));
    }

    private static ContentCandidate CreateCandidate(CandidateStatus status, DateTimeOffset scheduledAt) => new(
        "candidate-1",
        "topic",
        "content",
        scheduledAt,
        status,
        RiskLevel.Safe,
        80,
        0,
        ["activity-1"],
        GenerationType.Original,
        [],
        DateTimeOffset.UtcNow,
        DateTimeOffset.UtcNow);
}
