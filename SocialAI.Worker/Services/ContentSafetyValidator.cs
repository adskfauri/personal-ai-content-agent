using System.Globalization;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Options;

namespace SocialAI.Worker.Services;

public sealed class ContentSafetyValidator(IOptions<ContentSafetyOptions> options)
{
    private readonly ContentSafetyOptions _options = options.Value;

    public ContentValidationResult Validate(string content, int maximumLength)
    {
        var errors = new List<string>();
        var length = new StringInfo(content ?? string.Empty).LengthInTextElements;

        if (string.IsNullOrWhiteSpace(content))
        {
            errors.Add("Content is empty.");
        }
        else if (length < _options.MinimumLength)
        {
            errors.Add($"Content is shorter than {_options.MinimumLength} characters.");
        }

        if (length > maximumLength)
        {
            errors.Add($"Content exceeds the configured maximum of {maximumLength} characters.");
        }

        errors.AddRange(SensitiveDataDetector.FindMatches(content ?? string.Empty, _options.BlockedTerms));
        return new ContentValidationResult(errors.Count == 0, errors);
    }
}

public sealed record ContentValidationResult(bool IsValid, IReadOnlyCollection<string> Errors);
