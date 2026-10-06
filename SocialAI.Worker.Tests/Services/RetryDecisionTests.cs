using System.Net;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Tests.Services;

public sealed class RetryDecisionTests
{
    [Theory]
    [InlineData(HttpStatusCode.RequestTimeout, true)]
    [InlineData(HttpStatusCode.TooManyRequests, true)]
    [InlineData(HttpStatusCode.BadGateway, true)]
    [InlineData(HttpStatusCode.Unauthorized, false)]
    [InlineData(HttpStatusCode.Forbidden, false)]
    public void ShouldRetry_HandlesExpectedStatusCodes(HttpStatusCode statusCode, bool expected)
    {
        Assert.Equal(expected, RetryDecision.ShouldRetry(statusCode));
    }
}
