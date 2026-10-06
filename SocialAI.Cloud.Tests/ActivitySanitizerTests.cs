using Microsoft.Extensions.Options;
using SocialAI.Cloud.Domain;
using SocialAI.Cloud.Options;
using SocialAI.Cloud.Services;

namespace SocialAI.Cloud.Tests;

public sealed class ActivitySanitizerTests
{
    [Fact]
    public void SensitiveIdentifiersAreMaskedAndBlockedFromAutomaticCuration()
    {
        var sanitizer = new ActivitySanitizer(Microsoft.Extensions.Options.Options.Create(new PrivacyOptions()));

        var result = sanitizer.Sanitize("dbo.usp_USER_DATA token=abcdefghijklmnop https://localhost/admin/users");

        Assert.Equal(RiskLevel.Sensitive, result.Risk);
        Assert.True(result.PrivacyScore >= 40);
        Assert.DoesNotContain("usp_USER_DATA", result.SanitizedContent, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("abcdefghijklmnop", result.SanitizedContent, StringComparison.Ordinal);
        Assert.DoesNotContain("localhost", result.SanitizedContent, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void GeneralizedTechnicalLearningRemainsSafe()
    {
        var sanitizer = new ActivitySanitizer(Microsoft.Extensions.Options.Options.Create(new PrivacyOptions()));

        var result = sanitizer.Sanitize("ASP.NET Controller의 의존성을 인터페이스로 분리했다.");

        Assert.Equal(RiskLevel.Safe, result.Risk);
        Assert.Equal(0, result.PrivacyScore);
    }
}
