using System.Net;
using System.Text;
using System.Text.Json;
using SocialAI.LocalAiAgent;

namespace SocialAI.LocalAiAgent.Tests;

public sealed class LocalAiAgentRunnerTests
{
    [Fact]
    public async Task PollsWorkerOverHttpsRunsOnlyTheMockedLoopbackOllamaAndSubmitsItsResult()
    {
        using var cancellation = new CancellationTokenSource();
        var pollCount = 0;
        string? submittedResult = null;
        var workerHandler = new DelegateHandler(async (request, requestCancellationToken) =>
        {
            Assert.Equal("https", request.RequestUri?.Scheme);
            Assert.Equal("agent-test-key", request.Headers.GetValues("X-Local-AI-Agent-Key").Single());
            if (request.RequestUri?.AbsolutePath.EndsWith("/poll", StringComparison.Ordinal) == true)
            {
                using var heartbeat = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(requestCancellationToken));
                Assert.True(heartbeat.RootElement.GetProperty("runtimeReady").GetBoolean());
                Assert.False(heartbeat.RootElement.TryGetProperty("errorCode", out _));
                pollCount++;
                if (pollCount == 1)
                {
                    Assert.Equal(1, heartbeat.RootElement.GetProperty("models").GetArrayLength());
                    return Json("""{"job":{"jobId":"job-001","jobType":"TEST","action":"TEST","modelId":"gemma4:26b","prompt":"fixed mock prompt","maxTokens":32,"temperature":0.2,"leaseToken":"lease-001","leaseExpiresAtUtc":"2026-10-15T00:00:00Z"}}""");
                }

                Assert.False(heartbeat.RootElement.TryGetProperty("models", out _));
                cancellation.CancelAfter(TimeSpan.FromMilliseconds(50));
                return Json("""{"job":null,"pollAfterSeconds":30}""");
            }

            Assert.EndsWith("/api/local-ai/agent/jobs/job-001/complete", request.RequestUri?.AbsolutePath);
            submittedResult = await request.Content!.ReadAsStringAsync(requestCancellationToken);
            return Json("""{"accepted":true,"status":"COMPLETED"}""");
        });
        var ollamaHandler = new DelegateHandler((request, _) =>
        {
            Assert.Equal("127.0.0.1", request.RequestUri?.Host);
            Assert.Equal(11434, request.RequestUri?.Port);
            return Task.FromResult(request.RequestUri?.AbsolutePath switch
            {
                "/api/tags" => Json("""{"models":[{"name":"gemma4:26b","size":18000000000}]}"""),
                "/api/ps" => Json("""{"models":[]}"""),
                "/api/chat" => Json("""{"message":{"content":"모의 생성 결과"},"total_duration":1200000000,"eval_count":12,"eval_duration":1000000000}"""),
                _ => new HttpResponseMessage(HttpStatusCode.NotFound),
            });
        });
        using var workerHttp = new HttpClient(workerHandler) { Timeout = TimeSpan.FromSeconds(3) };
        using var ollamaHttp = new HttpClient(ollamaHandler) { Timeout = TimeSpan.FromSeconds(3) };
        var settings = new AgentSettings(new Uri("https://socialai.example/"), new Uri("http://127.0.0.1:11434"),
            "agent-test-key", true, 30, 30);
        var runner = new LocalAiAgentRunner(settings, workerHttp,
            new OllamaClient(ollamaHttp, settings.OllamaBaseUri), "agent-test-0001");

        await runner.RunAsync(cancellation.Token);

        Assert.Equal(2, pollCount);
        Assert.NotNull(submittedResult);
        using var completion = JsonDocument.Parse(submittedResult);
        Assert.Equal("agent-test-0001", completion.RootElement.GetProperty("agentId").GetString());
        Assert.Equal("lease-001", completion.RootElement.GetProperty("leaseToken").GetString());
        Assert.Equal("COMPLETED", completion.RootElement.GetProperty("status").GetString());
        Assert.Equal("모의 생성 결과", completion.RootElement.GetProperty("result").GetString());
    }

    [Fact]
    public async Task ReportsAnOllamaOutageWithoutSendingInvalidNullHeartbeatFields()
    {
        using var cancellation = new CancellationTokenSource();
        string? heartbeatJson = null;
        var workerHandler = new DelegateHandler(async (request, requestCancellationToken) =>
        {
            Assert.Equal("https", request.RequestUri?.Scheme);
            heartbeatJson = await request.Content!.ReadAsStringAsync(requestCancellationToken);
            cancellation.CancelAfter(TimeSpan.FromMilliseconds(50));
            return Json("""{"job":null,"pollAfterSeconds":30}""");
        });
        var ollamaHandler = new DelegateHandler((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));
        using var workerHttp = new HttpClient(workerHandler) { Timeout = TimeSpan.FromSeconds(3) };
        using var ollamaHttp = new HttpClient(ollamaHandler) { Timeout = TimeSpan.FromSeconds(3) };
        var settings = new AgentSettings(new Uri("https://socialai.example/"), new Uri("http://127.0.0.1:11434"),
            "agent-test-key", true, 30, 30);
        var runner = new LocalAiAgentRunner(settings, workerHttp,
            new OllamaClient(ollamaHttp, settings.OllamaBaseUri), "agent-test-0001");

        await runner.RunAsync(cancellation.Token);

        Assert.NotNull(heartbeatJson);
        using var heartbeat = JsonDocument.Parse(heartbeatJson);
        Assert.False(heartbeat.RootElement.GetProperty("runtimeReady").GetBoolean());
        Assert.Equal("OLLAMA_UNAVAILABLE", heartbeat.RootElement.GetProperty("errorCode").GetString());
        Assert.False(heartbeat.RootElement.TryGetProperty("models", out _));
    }

    private static HttpResponseMessage Json(string value) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(value, Encoding.UTF8, "application/json"),
    };

    private sealed class DelegateHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            respond(request, cancellationToken);
    }
}
