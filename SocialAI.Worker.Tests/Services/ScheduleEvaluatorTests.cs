using SocialAI.Worker.Services;

namespace SocialAI.Worker.Tests.Services;

public sealed class ScheduleEvaluatorTests
{
    [Fact]
    public void IsDue_UsesAsiaSeoulInsteadOfServerLocalTime()
    {
        var seoul = TimeZoneInfo.FindSystemTimeZoneById("Asia/Seoul");
        var utcNow = new DateTimeOffset(2026, 10, 1, 0, 0, 30, TimeSpan.Zero);

        Assert.True(ScheduleEvaluator.IsDue(utcNow, seoul, "09:00"));
        Assert.False(ScheduleEvaluator.IsDue(utcNow, seoul, "08:59"));
    }
}
