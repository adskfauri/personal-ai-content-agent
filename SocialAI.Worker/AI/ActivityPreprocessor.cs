using System.Text.RegularExpressions;
using SocialAI.Worker.Data.Entities;

namespace SocialAI.Worker.AI;

public sealed partial class ActivityPreprocessor
{
    public static IReadOnlyCollection<ActivityPromptItem> Process(IReadOnlyCollection<ActivityItem> activities) =>
        activities
            .Where(IsMeaningful)
            .GroupBy(x => $"{x.Source}::{x.SourceId}", StringComparer.OrdinalIgnoreCase)
            .Select(x => x.OrderByDescending(a => a.ActivityDate).First())
            .OrderBy(x => x.ActivityDate)
            .Take(100)
            .Select(x => new ActivityPromptItem(
                x.Source,
                x.ActivityType,
                x.ActivityDate,
                RedactAndLimit(x.Title, 500),
                RedactAndLimit(x.Content, 3000)))
            .ToArray();

    private static bool IsMeaningful(ActivityItem activity)
    {
        var combined = $"{activity.Title} {activity.Content}";
        return combined.Trim().Length >= 20 &&
               !MergeCommitRegex().IsMatch(combined) &&
               !GeneratedNoiseRegex().IsMatch(combined);
    }

    private static string RedactAndLimit(string value, int maximumLength)
    {
        var redacted = SecretRegex().Replace(value, "[REDACTED]");
        redacted = PrivateIpRegex().Replace(redacted, "[PRIVATE_IP]");
        return redacted.Length <= maximumLength ? redacted : redacted[..maximumLength];
    }

    [GeneratedRegex(@"\bmerge (branch|pull request)\b", RegexOptions.IgnoreCase)]
    private static partial Regex MergeCommitRegex();

    [GeneratedRegex(@"\b(bin|obj|node_modules|generated|build succeeded|0 error\(s\))\b", RegexOptions.IgnoreCase)]
    private static partial Regex GeneratedNoiseRegex();

    [GeneratedRegex(@"(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/-]{20,}|(?:Password|Pwd)\s*=\s*[^;\s]+)", RegexOptions.IgnoreCase)]
    private static partial Regex SecretRegex();

    [GeneratedRegex(@"\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b")]
    private static partial Regex PrivateIpRegex();
}

public sealed record ActivityPromptItem(
    string Source,
    string ActivityType,
    DateTimeOffset ActivityDate,
    string Title,
    string Content);
