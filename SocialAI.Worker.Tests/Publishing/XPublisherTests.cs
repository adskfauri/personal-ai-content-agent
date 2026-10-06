using System.Net;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Options;
using SocialAI.Worker.Publishing;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Tests.Publishing;

public sealed class XPublisherTests
{
    [Fact]
    public async Task PublishAsync_ReturnsFailureForUnauthorizedResponseWithoutRetrying()
    {
        var handler = new StubHandler(_ => new HttpResponseMessage(HttpStatusCode.Unauthorized)
        {
            Content = new StringContent("{\"error\":\"unauthorized\"}")
        });
        var client = new HttpClient(handler) { BaseAddress = new Uri("https://api.x.com/") };
        var factory = new StubHttpClientFactory(client);
        var retryExecutor = new HttpRetryExecutor(
            Microsoft.Extensions.Options.Options.Create(new ExternalApiOptions { MaxAttempts = 3, BaseDelaySeconds = 1, TimeoutSeconds = 5 }),
            TimeProvider.System,
            NullLogger<HttpRetryExecutor>.Instance);
        var publisher = new XPublisher(
            factory,
            Microsoft.Extensions.Options.Options.Create(new XOptions { AccessToken = "test-token" }),
            retryExecutor,
            NullLogger<XPublisher>.Instance);

        var result = await publisher.PublishAsync("This is a valid test post for the X API.", CancellationToken.None);

        Assert.False(result.Success);
        Assert.Equal(401, result.HttpStatusCode);
        Assert.Equal(0, result.RetryCount);
        Assert.Equal(1, handler.CallCount);
    }

    private sealed class StubHttpClientFactory(HttpClient client) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => client;
    }

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> responseFactory) : HttpMessageHandler
    {
        public int CallCount { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            CallCount++;
            return Task.FromResult(responseFactory(request));
        }
    }
}
