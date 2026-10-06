using System.Text.RegularExpressions;

namespace SocialAI.Worker.Services;

public sealed partial class SensitiveDataDetector
{
    public static IReadOnlyCollection<string> FindMatches(string content, IEnumerable<string> blockedTerms)
    {
        var matches = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        AddIfMatch(OpenAiKeyRegex(), content, "API key pattern");
        AddIfMatch(GitHubTokenRegex(), content, "GitHub token pattern");
        AddIfMatch(BearerTokenRegex(), content, "Bearer token pattern");
        AddIfMatch(ConnectionStringPasswordRegex(), content, "connection string password");
        AddIfMatch(PrivateIpRegex(), content, "private IP address");

        foreach (var blockedTerm in blockedTerms.Where(x => !string.IsNullOrWhiteSpace(x)))
        {
            if (content.Contains(blockedTerm, StringComparison.OrdinalIgnoreCase))
            {
                matches.Add($"blocked term: {blockedTerm}");
            }
        }

        return matches;

        void AddIfMatch(Regex regex, string input, string label)
        {
            if (regex.IsMatch(input))
            {
                matches.Add(label);
            }
        }
    }

    [GeneratedRegex(@"\bsk-[A-Za-z0-9_-]{20,}\b", RegexOptions.IgnoreCase)]
    private static partial Regex OpenAiKeyRegex();

    [GeneratedRegex(@"\bgh[pousr]_[A-Za-z0-9]{20,}\b", RegexOptions.IgnoreCase)]
    private static partial Regex GitHubTokenRegex();

    [GeneratedRegex(@"\bBearer\s+[A-Za-z0-9._~+/-]{20,}={0,2}", RegexOptions.IgnoreCase)]
    private static partial Regex BearerTokenRegex();

    [GeneratedRegex(@"(?:Password|Pwd)\s*=\s*[^;\s]+", RegexOptions.IgnoreCase)]
    private static partial Regex ConnectionStringPasswordRegex();

    [GeneratedRegex(@"\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b")]
    private static partial Regex PrivateIpRegex();
}
