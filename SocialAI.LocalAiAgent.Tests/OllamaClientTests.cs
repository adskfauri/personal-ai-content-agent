using System.Net;
using System.Text;
using SocialAI.LocalAiAgent;

namespace SocialAI.LocalAiAgent.Tests;

public sealed class OllamaClientTests
{
    [Theory]
    [InlineData("http://0.0.0.0:11434")]
    [InlineData("http://192.168.1.20:11434")]
    [InlineData("http://127.0.0.1:11435")]
    [InlineData("https://127.0.0.1:11434")]
    public void RequiresOllamaToUseLoopbackAndItsPrivateDefaultPort(string endpoint)
    {
        Assert.Throws<ArgumentException>(() => new OllamaClient(new HttpClient(), new Uri(endpoint)));
    }

    [Fact]
    public async Task ReadsInstalledModelsFromTheOllamaTagsApi()
    {
        var handler = new StubHandler(request =>
        {
            Assert.Equal("/api/tags", request.RequestUri?.AbsolutePath);
            return Json("""{"models":[{"name":"gemma4:26b","size":18000000000,"modified_at":"2026-10-01T00:00:00Z"},{"name":"nomic-embed-text:latest","size":274000000}]}""");
        });
        var client = new OllamaClient(new HttpClient(handler), new Uri("http://127.0.0.1:11434"));

        var models = await client.GetModelsAsync(CancellationToken.None);

        Assert.Collection(models,
            model => Assert.Equal("gemma4:26b", model.ModelId),
            model => Assert.Equal("nomic-embed-text:latest", model.ModelId));
    }

    [Fact]
    public async Task UsesOnlyFixedOllamaChatApiAndReturnsObservedMetrics()
    {
        var calls = 0;
        var handler = new StubHandler(request =>
        {
            calls++;
            if (request.RequestUri?.AbsolutePath == "/api/tags") return Json("""{"models":[{"name":"gemma4:26b","size":1000}]}""");
            if (request.RequestUri?.AbsolutePath == "/api/ps") return Json("""{"models":[]}""");
            Assert.Equal("/api/chat", request.RequestUri?.AbsolutePath);
            var body = request.Content!.ReadAsStringAsync().GetAwaiter().GetResult();
            Assert.Contains("\"stream\":false", body);
            Assert.Contains("\"think\":false", body);
            Assert.Contains("\"model\":\"gemma4:26b\"", body);
            Assert.Contains("Only a fixed prompt", body);
            Assert.DoesNotContain("tools", body);
            return Json("""{"message":{"content":"안전한 응답"},"load_duration":20000000,"total_duration":1500000000,"eval_count":30,"eval_duration":1000000000}""");
        });
        var client = new OllamaClient(new HttpClient(handler), new Uri("http://127.0.0.1:11434"));
        var job = new AgentJob("job-1", "TEST", "TEST", "gemma4:26b", "Only a fixed prompt", 64, 0.2, "lease", DateTimeOffset.UtcNow.AddMinutes(1));

        var generated = await client.GenerateAsync(job, CancellationToken.None);

        Assert.Equal("안전한 응답", generated.Result);
        Assert.Equal(30, generated.Metrics.OutputTokens);
        Assert.Equal(30, generated.Metrics.TokensPerSecond);
        Assert.True(generated.Metrics.ColdStart);
        Assert.Equal(3, calls);
    }

    [Fact]
    public async Task DoesNotRunAJobWhoseModelIsNotInstalled()
    {
        var handler = new StubHandler(_ => Json("""{"models":[{"name":"llama3.1:8b","size":1000}]}"""));
        var client = new OllamaClient(new HttpClient(handler), new Uri("http://127.0.0.1:11434"));
        var job = new AgentJob("job-2", "TEST", "TEST", "gemma4:31b", "prompt", 64, 0.2, "lease", DateTimeOffset.UtcNow.AddMinutes(1));

        await Assert.ThrowsAsync<OllamaModelMissingException>(() => client.GenerateAsync(job, CancellationToken.None));
    }

    [Fact]
    public void RequiresHttpsForTheWorkerAndKeepsTheAgentDisabledUnlessExplicitlyEnabled()
    {
        Assert.Throws<InvalidOperationException>(() => new AgentSettings(new Uri("http://worker.example"),
            new Uri("http://127.0.0.1:11434"), "secret", true, 30, 600));
        Assert.False(new AgentSettings(new Uri("https://worker.example"), new Uri("http://127.0.0.1:11434"),
            "secret", false, 30, 600).Enabled);
        Assert.Throws<InvalidOperationException>(() => new AgentSettings(new Uri("https://worker.example?redirect=1"),
            new Uri("http://127.0.0.1:11434"), "secret", false, 30, 600));
        Assert.Throws<ArgumentOutOfRangeException>(() => new AgentSettings(new Uri("https://worker.example"),
            new Uri("http://127.0.0.1:11434"), "secret", false, 15, 600));
    }

    [Fact]
    public void PersistsTheSameOpaqueAgentIdentityAcrossRestarts()
    {
        var directory = Path.Combine(Path.GetTempPath(), "SocialAI-AgentIdentityTests", Guid.NewGuid().ToString("N"));
        try
        {
            var first = AgentIdentityStore.GetOrCreate(directory);
            var second = AgentIdentityStore.GetOrCreate(directory);

            Assert.Equal(first, second);
            Assert.Matches("^[a-f0-9]{32}$", first);
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    private static HttpResponseMessage Json(string value) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(value, Encoding.UTF8, "application/json"),
    };

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(respond(request));
    }
}
