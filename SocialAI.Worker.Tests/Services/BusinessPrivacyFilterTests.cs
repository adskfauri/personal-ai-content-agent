using Microsoft.Extensions.Options;
using SocialAI.Worker.Options;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Tests.Services;

public sealed class BusinessPrivacyFilterTests
{
    [Fact]
    public void InternalDetailsRaiseRiskAndSanitize()
    {
        var filter = new BusinessPrivacyFilter(Microsoft.Extensions.Options.Options.Create(new ContentSafetyOptions
        {
            BlockedTerms = ["회사서비스"]
        }));
        const string value = "회사서비스 https://localhost:5001/api dbo.usp_PAY_ORDER";

        var assessment = filter.Assess(value);
        var sanitized = BusinessPrivacyFilter.Sanitize(value);

        Assert.True(assessment.Risk >= 40);
        Assert.Contains("blocked-term", assessment.Reasons);
        Assert.DoesNotContain("localhost", sanitized, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("usp_PAY_ORDER", sanitized, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void GeneralTechnicalTextRemainsLowRisk()
    {
        var filter = new BusinessPrivacyFilter(Microsoft.Extensions.Options.Options.Create(new ContentSafetyOptions()));

        Assert.Equal(0, filter.Assess("OAuth 토큰을 소스에 저장하지 않고 Secret Store로 관리").Risk);
    }
}
