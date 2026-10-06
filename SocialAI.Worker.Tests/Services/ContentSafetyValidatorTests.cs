using Microsoft.Extensions.Options;
using SocialAI.Worker.Options;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Tests.Services;

public sealed class ContentSafetyValidatorTests
{
    private readonly ContentSafetyValidator _validator = new(
        Microsoft.Extensions.Options.Options.Create(new ContentSafetyOptions
        {
            MinimumLength = 10,
            BlockedTerms = ["internal-project"]
        }));

    [Fact]
    public void Validate_RejectsTooShortContent()
    {
        var result = _validator.Validate("short", 280);

        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, x => x.Contains("shorter", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Validate_RejectsSecretAndBlockedTerm()
    {
        var result = _validator.Validate(
            "internal-project token sk-123456789012345678901234567890 should never be posted",
            280);

        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, x => x.Contains("API key", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(result.Errors, x => x.Contains("blocked term", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Validate_RejectsTextOverPlatformLimit()
    {
        var result = _validator.Validate(new string('가', 281), 280);

        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, x => x.Contains("exceeds", StringComparison.OrdinalIgnoreCase));
    }
}
