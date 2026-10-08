using System.Net;
using Microsoft.Extensions.Logging.Abstractions;
using SocialAI.Worker.Options;
using SocialAI.Worker.Publishing;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Tests.Publishing;

public sealed class ThreadsPublisherTests
{
    [Theory]
    [InlineData("{}", 200)]
    [InlineData("invalid JSON", 200)]
    [InlineData("{}", 503)]
    public async Task PublishAsync_UncertainResponseIsNeverRetried(string body, int status)
    {
        var handler = new SequenceHandler(new Queue<HttpResponseMessage>(
        [JsonResponse("{\"id\":\"container-qa\"}"), new((HttpStatusCode)status) { Content = new StringContent(body) }]));
        var factory = new StubHttpClientFactory(new HttpClient(handler) { BaseAddress = new Uri("https://graph.threads.net/") });
        var retry = new HttpRetryExecutor(Microsoft.Extensions.Options.Options.Create(new ExternalApiOptions { MaxAttempts = 3 }),
            TimeProvider.System, NullLogger<HttpRetryExecutor>.Instance);
        var publisher = new ThreadsPublisher(factory, Microsoft.Extensions.Options.Options.Create(new ThreadsOptions { AccessToken = "test-token" }),
            retry, NullLogger<ThreadsPublisher>.Instance);
        var result = await publisher.PublishAsync("QA fixture only", CancellationToken.None);
        Assert.False(result.Success);
        Assert.True(result.Uncertain);
        Assert.Equal(2, handler.Paths.Count);
    }
    [Fact]
    public async Task PublishAsync_UsesCurrentUnversionedTwoStepEndpoints()
    {
        var handler = new SequenceHandler(new Queue<HttpResponseMessage>(
        [
            JsonResponse("{\"id\":\"container-1\"}"),
            JsonResponse("{\"id\":\"thread-1\"}")
        ]));
        var factory = new StubHttpClientFactory(new HttpClient(handler)
        {
            BaseAddress = new Uri("https://graph.threads.net/")
        });
        var retryExecutor = new HttpRetryExecutor(
            Microsoft.Extensions.Options.Options.Create(new ExternalApiOptions { MaxAttempts = 1 }),
            TimeProvider.System,
            NullLogger<HttpRetryExecutor>.Instance);
        var publisher = new ThreadsPublisher(
            factory,
            Microsoft.Extensions.Options.Options.Create(new ThreadsOptions { AccessToken = "test-token" }),
            retryExecutor,
            NullLogger<ThreadsPublisher>.Instance);

        var result = await publisher.PublishAsync("This is a valid Threads test post.", CancellationToken.None);

        Assert.True(result.Success);
        Assert.Equal("thread-1", result.RemotePostId);
        Assert.Equal(["/me/threads", "/me/threads_publish"], handler.Paths);
    }

    private static HttpResponseMessage JsonResponse(string json) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(json)
    };

    private sealed class StubHttpClientFactory(HttpClient client) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => client;
    }

    private sealed class SequenceHandler(Queue<HttpResponseMessage> responses) : HttpMessageHandler
    {
        public List<string> Paths { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Paths.Add(request.RequestUri?.AbsolutePath ?? string.Empty);
            return Task.FromResult(responses.Dequeue());
        }
    }
}
