using System.Net;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using SocialAI.Cloud.Domain;
using SocialAI.Cloud.Options;
using SocialAI.Cloud.Services;
using SocialAI.Cloud.Storage;

namespace SocialAI.Cloud.Tests;

public sealed class PublishJobTests
{
    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task PublishOutcomeRequiresActualPostId(bool live, bool hasPostId)
    {
        var store = new InMemoryCloudStore();
        var now = DateTimeOffset.UtcNow;
        var candidate = new ContentCandidate("qa", "QA", "QA fixture content", now.AddMinutes(-1), CandidateStatus.Approved,
            RiskLevel.Safe, 80, 0, [], GenerationType.Original, [], now, now);
        await store.UpsertCandidateAsync(candidate, CancellationToken.None);
        var handler = new ResponseHandler(hasPostId);
        var factory = new ClientFactory(new HttpClient(handler));
        var notifications = new NotificationService(store, Microsoft.Extensions.Options.Options.Create(new PushOptions()), Microsoft.Extensions.Options.Options.Create(new TelegramOptions()),
            factory, NullLogger<NotificationService>.Instance);
        var job = new PublishJobService(store, factory, notifications,
            Microsoft.Extensions.Options.Options.Create(new ContentAgentOptions { PublishMode = live ? "LIVE" : "DRY_RUN" }),
            Microsoft.Extensions.Options.Options.Create(new ThreadsCloudOptions { Enabled = true, AccessToken = "test-token" }),
            TimeProvider.System, NullLogger<PublishJobService>.Instance);
        var count = await job.RunAsync(CancellationToken.None);
        var actual = await store.GetCandidateAsync("qa", CancellationToken.None);
        Assert.Equal(live && hasPostId ? CandidateStatus.Published : live ? CandidateStatus.Failed : CandidateStatus.Approved, actual!.Status);
        Assert.Equal(live && hasPostId ? 1 : 0, count);
        await job.RunAsync(CancellationToken.None);
        Assert.Equal(live ? 2 : 0, handler.Count);
        Assert.False(handler.CredentialInUrl);
        if (live && !hasPostId) Assert.False(await store.TryAcquirePublishAsync("qa", "Threads", CancellationToken.None));
    }
    private sealed class ClientFactory(HttpClient client) : IHttpClientFactory
    { public HttpClient CreateClient(string name) => client; }
    private sealed class ResponseHandler(bool hasPostId) : HttpMessageHandler
    {
        public int Count { get; private set; }
        public bool CredentialInUrl { get; private set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Count++;
            CredentialInUrl |= request.RequestUri!.Query.Contains("access_token", StringComparison.Ordinal);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            { Content = new StringContent(Count == 1 ? "{\"id\":\"qa-container\"}" : hasPostId ? "{\"id\":\"qa-post\"}" : "{}") });
        }
    }
}
