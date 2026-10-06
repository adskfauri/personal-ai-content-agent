using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Options;

namespace SocialAI.Worker.Services;

public sealed partial class BusinessPrivacyFilter(IOptions<ContentSafetyOptions> options)
{
    private readonly ContentSafetyOptions _options = options.Value;

    public PrivacyAssessment Assess(string text)
    {
        var value = text ?? string.Empty;
        var matches = new List<string>();
        foreach (var blockedTerm in _options.BlockedTerms)
        {
            if (!string.IsNullOrWhiteSpace(blockedTerm) &&
                value.Contains(blockedTerm, StringComparison.OrdinalIgnoreCase))
            {
                matches.Add("blocked-term");
            }
        }

        if (SensitiveDataDetector.FindMatches(value, []).Count > 0)
        {
            matches.Add("secret-or-private-network");
        }

        if (InternalUrlRegex().IsMatch(value) || DatabaseIdentifierRegex().IsMatch(value))
        {
            matches.Add("internal-business-detail");
        }

        // A single confirmed business-sensitive signal is enough to block a candidate
        // under the default threshold; multiple signals still cap at 100.
        var risk = Math.Min(100, matches.Count * 50);
        return new PrivacyAssessment(risk, matches);
    }

    public static string Sanitize(string text)
    {
        var value = text ?? string.Empty;
        value = InternalUrlRegex().Replace(value, "[INTERNAL_URL]");
        value = DatabaseIdentifierRegex().Replace(value, "[INTERNAL_IDENTIFIER]");
        return value;
    }

    [GeneratedRegex(@"(?:https?://|www\.)[^\s]*(?:localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.)[^\s]*", RegexOptions.IgnoreCase)]
    private static partial Regex InternalUrlRegex();

    [GeneratedRegex(@"\b(?:dbo\.)?(?:usp?|sp|proc|tbl|table)_[A-Za-z0-9_]+\b", RegexOptions.IgnoreCase)]
    private static partial Regex DatabaseIdentifierRegex();
}

public sealed record PrivacyAssessment(int Risk, IReadOnlyCollection<string> Reasons);
