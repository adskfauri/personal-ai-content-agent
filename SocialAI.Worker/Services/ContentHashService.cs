using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace SocialAI.Worker.Services;

public static partial class ContentHashService
{
    public static string Compute(string threadsText, string xText)
    {
        var normalized = Normalize($"{threadsText}\n{xText}");
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(normalized)));
    }

    private static string Normalize(string value) => MultipleWhitespaceRegex().Replace(value.Trim(), " ").ToUpperInvariant();

    [GeneratedRegex(@"\s+")]
    private static partial Regex MultipleWhitespaceRegex();
}
