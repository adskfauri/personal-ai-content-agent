using SocialAI.Worker.AI;
using SocialAI.Worker.Data.Entities;

namespace SocialAI.Worker.Tests.Activities;

public sealed class ActivityPreprocessorTests
{
    [Fact]
    public void Process_RemovesMergeNoiseAndRedactsKnownSecrets()
    {
        var activities = new[]
        {
            Create("1", "Merge branch 'main'", "routine merge activity"),
            Create("2", "OAuth posting implementation", "token sk-123456789012345678901234567890 was accidentally included")
        };

        var result = ActivityPreprocessor.Process(activities);

        var item = Assert.Single(result);
        Assert.DoesNotContain("sk-", item.Content, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("[REDACTED]", item.Content, StringComparison.Ordinal);
    }

    private static ActivityItem Create(string id, string title, string content) => new()
    {
        Source = "GitHub",
        SourceId = id,
        ActivityType = "Push",
        Title = title,
        Content = content,
        ActivityDate = DateTimeOffset.UtcNow
    };
}
