using SocialAI.Worker.Data.Entities;

namespace SocialAI.Worker.Services;

public static class ActivityTopicClassifier
{
    private static readonly string[] TechnicalKeywords =
    [
        "개발", "코드", "프로그래밍", "api", "sql", "c#", ".net", "asp.net", "mvc",
        "database", "db", "git", "github", "merge", "branch", "docker", "cloud",
        "azure", "aws", "threads", "oauth", "token", "di", "dependency injection",
        "interface", "service", "controller", "repository", "test", "테스트",
        "ai", "gpt", "codex", "llm", "자동화", "설계", "리팩터링", "버그", "오류"
    ];

    private static readonly string[] PersonalKeywords =
    [
        "게임", "음식", "맛집", "요리", "건강", "가족", "재정", "주식", "쇼핑",
        "여행", "개인 일정", "약속", "사적인 고민", "잡담", "game", "food", "health",
        "family", "finance", "shopping", "travel", "private worry", "small talk"
    ];

    public static bool IsTechnical(ActivityItem activity)
    {
        var text = $"{activity.Title} {activity.Content}";
        if (PersonalKeywords.Any(keyword => text.Contains(keyword, StringComparison.OrdinalIgnoreCase)))
        {
            return false;
        }

        return TechnicalKeywords.Any(keyword => text.Contains(keyword, StringComparison.OrdinalIgnoreCase));
    }

    public static string Classify(ActivityItem activity)
    {
        var text = $"{activity.Title} {activity.Content}";
        if (text.Contains("ai", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("gpt", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("codex", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("llm", StringComparison.OrdinalIgnoreCase))
        {
            return "AIUsage";
        }

        if (text.Contains("git", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("merge", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("branch", StringComparison.OrdinalIgnoreCase))
        {
            return "DevTip";
        }

        if (text.Contains("sql", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("db", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("database", StringComparison.OrdinalIgnoreCase))
        {
            return "Architecture";
        }

        if (text.Contains("오류", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("버그", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("error", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("exception", StringComparison.OrdinalIgnoreCase))
        {
            return "ProblemSolving";
        }

        return "Learning";
    }
}
