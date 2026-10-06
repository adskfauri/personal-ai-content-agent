using SocialAI.Worker.Data.Entities;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Tests.Activities;

public sealed class ActivityDeduplicatorTests
{
    [Fact]
    public void RemoveDuplicates_KeepsLatestItemForSameSourceAndSourceId()
    {
        var older = Create("GitHub", "123", new DateTimeOffset(2026, 10, 1, 0, 0, 0, TimeSpan.Zero));
        var newer = Create("github", "123", new DateTimeOffset(2026, 10, 1, 1, 0, 0, TimeSpan.Zero));

        var result = ActivityDeduplicator.RemoveDuplicates([older, newer]);

        var item = Assert.Single(result);
        Assert.Same(newer, item);
    }

    private static ActivityItem Create(string source, string sourceId, DateTimeOffset activityDate) => new()
    {
        Source = source,
        SourceId = sourceId,
        ActivityDate = activityDate
    };
}
