using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using SocialAI.Cloud.Domain;
using SocialAI.Cloud.Options;

namespace SocialAI.Cloud.Services;

public sealed partial class ActivitySanitizer(IOptions<PrivacyOptions> options)
{
    private readonly PrivacyOptions _options = options.Value;

    public SanitizationResult Sanitize(string input)
    {
        var value = input ?? string.Empty;
        var reasons = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        value = Replace(SecretRegex(), value, "[SECRET]", "secret", reasons);
        value = Replace(ConnectionStringRegex(), value, "[CONNECTION_STRING]", "connection-string", reasons);
        value = Replace(EmailRegex(), value, "[EMAIL]", "email", reasons);
        value = Replace(PhoneRegex(), value, "[PHONE]", "phone", reasons);
        value = Replace(PrivateIpRegex(), value, "[PRIVATE_IP]", "private-ip", reasons);
        value = Replace(InternalUrlRegex(), value, "[INTERNAL_URL]", "internal-url", reasons);
        value = Replace(DatabaseIdentifierRegex(), value, "[INTERNAL_IDENTIFIER]", "database-identifier", reasons);
        value = Replace(TicketRegex(), value, "[TICKET]", "ticket", reasons);

        foreach (var term in _options.BlockedTerms.Where(x => !string.IsNullOrWhiteSpace(x)))
        {
            if (!value.Contains(term, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            value = value.Replace(term, "[PRIVATE_TERM]", StringComparison.OrdinalIgnoreCase);
            reasons.Add("configured-private-term");
        }

        var privacyScore = Math.Min(100, reasons.Count * 50);
        var risk = privacyScore >= _options.BlockThreshold
            ? RiskLevel.Sensitive
            : reasons.Count > 0
                ? RiskLevel.Review
                : RiskLevel.Safe;
        return new SanitizationResult(value.Trim(), risk, privacyScore, reasons.ToArray());
    }

    private static string Replace(
        Regex regex,
        string value,
        string replacement,
        string reason,
        HashSet<string> reasons)
    {
        if (!regex.IsMatch(value))
        {
            return value;
        }

        reasons.Add(reason);
        return regex.Replace(value, replacement);
    }

    [GeneratedRegex(@"(?i)\b(?:sk-[A-Za-z0-9_-]{16,}|gh[opusr]_[A-Za-z0-9]{20,}|bearer\s+[A-Za-z0-9._~-]{16,}|(?:api[_-]?key|token|password|secret)\s*[:=]\s*[^\s;]{8,})")]
    private static partial Regex SecretRegex();

    [GeneratedRegex(@"(?i)(?:Server|Data Source)\s*=.+?(?:Password|Pwd)\s*=.+?(?:;|$)")]
    private static partial Regex ConnectionStringRegex();

    [GeneratedRegex(@"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", RegexOptions.IgnoreCase)]
    private static partial Regex EmailRegex();

    [GeneratedRegex(@"(?<!\d)(?:01[016789][- ]?\d{3,4}[- ]?\d{4})(?!\d)")]
    private static partial Regex PhoneRegex();

    [GeneratedRegex(@"\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|127\.0\.0\.1)\b")]
    private static partial Regex PrivateIpRegex();

    [GeneratedRegex(@"(?i)https?://[^\s]*(?:localhost|\.local\b|\.internal\b|/internal/|/admin/)[^\s]*")]
    private static partial Regex InternalUrlRegex();

    [GeneratedRegex(@"(?i)\b(?:dbo\.)?(?:usp?|sp|proc|tbl|table)_[A-Za-z0-9_]+\b")]
    private static partial Regex DatabaseIdentifierRegex();

    [GeneratedRegex(@"\b[A-Z]{2,10}-\d{2,10}\b")]
    private static partial Regex TicketRegex();
}

public sealed record SanitizationResult(
    string SanitizedContent,
    RiskLevel Risk,
    int PrivacyScore,
    IReadOnlyCollection<string> Reasons);
