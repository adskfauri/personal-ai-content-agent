using SocialAI.Worker.Data.Entities;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Tests.Services;

public sealed class ActivityTopicClassifierTests
{
    [Fact]
    public void TechnicalConversation_IsIncludedAndClassified()
    {
        var activity = Create("OAuth API 오류를 재현하고 테스트로 수정");

        Assert.True(ActivityTopicClassifier.IsTechnical(activity));
        Assert.Equal("AIUsage", ActivityTopicClassifier.Classify(Create("GPT로 OAuth API 테스트 자동화")));
        Assert.Equal("ProblemSolving", ActivityTopicClassifier.Classify(activity));
    }

    [Fact]
    public void PersonalConversation_IsExcludedEvenWhenItContainsGenericWords()
    {
        var activity = Create("게임 일정과 개인 고민을 정리");

        Assert.False(ActivityTopicClassifier.IsTechnical(activity));
    }

    private static ActivityItem Create(string text) => new()
    {
        Title = text,
        Content = text,
        ActivityDate = DateTimeOffset.UtcNow
    };
}
