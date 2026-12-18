using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace SocialAI.LocalAiAgent;

public sealed class LocalAiAgentRunner(AgentSettings settings, HttpClient workerHttp, OllamaClient ollama, string? agentId = null)
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly string _agentId = agentId ?? AgentIdentityStore.GetOrCreate();
    private string? _lastInventoryFingerprint;
    private DateTimeOffset? _lastInventoryReportedUtc;

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested)
        {
            try
            {
                IReadOnlyList<OllamaModel>? models = null;
                string? runtimeError = null;
                try { models = await ollama.GetModelsAsync(cancellationToken); }
                catch (Exception error) when (error is HttpRequestException or TaskCanceledException or InvalidDataException)
                {
                    runtimeError = "OLLAMA_UNAVAILABLE";
                }

                var fingerprint = models is null ? null : InventoryFingerprint(models);
                var shouldReportInventory = models is not null && (fingerprint != _lastInventoryFingerprint
                    || _lastInventoryReportedUtc is null || DateTimeOffset.UtcNow - _lastInventoryReportedUtc >= TimeSpan.FromMinutes(15));
                var job = await PollAsync(shouldReportInventory ? models : null, runtimeError, cancellationToken);
                if (shouldReportInventory)
                {
                    _lastInventoryFingerprint = fingerprint;
                    _lastInventoryReportedUtc = DateTimeOffset.UtcNow;
                }
                if (job is not null)
                {
                    await ProcessJobAsync(job, models ?? [], cancellationToken);
                    continue;
                }
                await Task.Delay(TimeSpan.FromSeconds(runtimeError is null ? settings.PollIntervalSeconds : Math.Min(30, settings.PollIntervalSeconds * 3)), cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { return; }
            catch (HttpRequestException)
            {
                Console.Error.WriteLine($"[{DateTimeOffset.Now:yyyy-MM-dd HH:mm:ss}] SocialAI Worker is unreachable or returned an error; the Agent will retry. No prompt or key was logged.");
                await Task.Delay(TimeSpan.FromSeconds(Math.Min(60, settings.PollIntervalSeconds * 4)), cancellationToken);
            }
            catch (TaskCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                Console.Error.WriteLine($"[{DateTimeOffset.Now:yyyy-MM-dd HH:mm:ss}] poll timed out (no response from the Worker); the Agent will retry.");
                await Task.Delay(TimeSpan.FromSeconds(Math.Min(60, settings.PollIntervalSeconds * 2)), cancellationToken);
            }
            catch (AgentAuthenticationException)
            {
                Console.Error.WriteLine("SocialAI Agent authentication failed. Check the Worker Secret and local Credential Manager entry.");
                await Task.Delay(TimeSpan.FromSeconds(60), cancellationToken);
            }
        }
    }

    private async Task<AgentJob?> PollAsync(IReadOnlyList<OllamaModel>? models, string? runtimeError, CancellationToken cancellationToken)
    {
        var request = new Dictionary<string, object?>
        {
            ["agentId"] = _agentId,
            ["displayName"] = "Local AI Agent",
            ["runtimeReady"] = runtimeError is null,
        };
        if (runtimeError is not null) request["errorCode"] = runtimeError;
        if (models is not null) request["models"] = models.Select(model => new
            { modelId = model.ModelId, sizeBytes = model.SizeBytes, modifiedAtUtc = model.ModifiedAtUtc }).ToArray();
        using var response = await PostAsync("api/local-ai/agent/poll", request, cancellationToken);
        // 매 poll 결과를 한 줄로 남긴다(상태 코드·시각·Ollama 상태만. 키와 프롬프트는 기록하지 않는다).
        Console.WriteLine($"[{DateTimeOffset.Now:yyyy-MM-dd HH:mm:ss}] poll HTTP {(int)response.StatusCode} host={settings.ApiBaseUri.Host} agent={_agentId[..Math.Min(8, _agentId.Length)]} ollama={(runtimeError ?? "ready")} models={(models is null ? "-" : models.Count.ToString(System.Globalization.CultureInfo.InvariantCulture))}");
        if (response.StatusCode == HttpStatusCode.Unauthorized) throw new AgentAuthenticationException();
        if (!response.IsSuccessStatusCode) throw new HttpRequestException("SocialAI Agent poll failed with HTTP " + (int)response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<PollResponse>(JsonOptions, cancellationToken);
        if (payload?.Job is null) return null;
        return new AgentJob(payload.Job.JobId, payload.Job.JobType, payload.Job.Action, payload.Job.ModelId,
            payload.Job.Prompt, payload.Job.MaxTokens, payload.Job.Temperature, payload.Job.LeaseToken,
            payload.Job.LeaseExpiresAtUtc);
    }

    private async Task ProcessJobAsync(AgentJob job, IReadOnlyList<OllamaModel> models, CancellationToken cancellationToken)
    {
        AgentResultRequest result;
        if (!models.Any(model => string.Equals(model.ModelId, job.ModelId, StringComparison.Ordinal)))
        {
            result = new AgentResultRequest(_agentId, job.LeaseToken, "FAILED", null, "MODEL_NOT_INSTALLED",
                "The leased model is not present in the current Ollama model list.", false, null);
        }
        else
        {
            using var jobCancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            jobCancellation.CancelAfter(TimeSpan.FromSeconds(settings.RequestTimeoutSeconds));
            try
            {
                var generation = await ollama.GenerateAsync(job, jobCancellation.Token);
                result = new AgentResultRequest(_agentId, job.LeaseToken, "COMPLETED", generation.Result, null, null, false, generation.Metrics);
            }
            catch (OllamaModelMissingException)
            {
                result = new AgentResultRequest(_agentId, job.LeaseToken, "FAILED", null, "MODEL_NOT_INSTALLED",
                    "The requested model was not available in Ollama.", false, null);
            }
            catch (OllamaHttpException error)
            {
                result = new AgentResultRequest(_agentId, job.LeaseToken, "FAILED", null, "OLLAMA_HTTP_" + error.StatusCode,
                    "Ollama rejected the generation request.", error.StatusCode >= 500, null);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                result = new AgentResultRequest(_agentId, job.LeaseToken, "FAILED", null, "OLLAMA_TIMEOUT",
                    "Ollama generation timed out.", true, null);
            }
            catch (HttpRequestException)
            {
                result = new AgentResultRequest(_agentId, job.LeaseToken, "FAILED", null, "OLLAMA_CONNECTION_FAILED",
                    "Ollama loopback endpoint could not be reached.", true, null);
            }
            catch (InvalidDataException)
            {
                result = new AgentResultRequest(_agentId, job.LeaseToken, "FAILED", null, "OLLAMA_INVALID_RESPONSE",
                    "Ollama returned an invalid or empty response.", false, null);
            }
        }

        using var response = await PostAsync($"api/local-ai/agent/jobs/{Uri.EscapeDataString(job.JobId)}/complete", result, cancellationToken);
        if (response.StatusCode == HttpStatusCode.Unauthorized) throw new AgentAuthenticationException();
        if (response.StatusCode == HttpStatusCode.Conflict)
        {
            Console.Error.WriteLine("The job lease expired or was already accepted; its result was discarded.");
            return;
        }
        if (!response.IsSuccessStatusCode) throw new HttpRequestException("SocialAI Agent result submission failed with HTTP " + (int)response.StatusCode);
        Console.WriteLine($"Local AI job {job.JobId} completed with status {result.Status}. Prompt and generated content are not logged.");
    }

    private async Task<HttpResponseMessage> PostAsync(string relativePath, object body, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(settings.ApiBaseUri, relativePath))
        {
            Content = JsonContent.Create(body, options: JsonOptions),
        };
        request.Headers.Add("X-Local-AI-Agent-Key", settings.AgentKey);
        return await workerHttp.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
    }

    private static string InventoryFingerprint(IReadOnlyList<OllamaModel> models) => string.Join("\n", models
        .OrderBy(model => model.ModelId, StringComparer.Ordinal)
        .Select(model => $"{model.ModelId}\t{model.SizeBytes}\t{model.ModifiedAtUtc?.ToUniversalTime():O}"));

    private sealed class PollResponse { public PollJob? Job { get; init; } }
    private sealed class PollJob
    {
        public string JobId { get; init; } = string.Empty;
        public string JobType { get; init; } = string.Empty;
        public string Action { get; init; } = string.Empty;
        public string ModelId { get; init; } = string.Empty;
        public string Prompt { get; init; } = string.Empty;
        public int MaxTokens { get; init; }
        public double Temperature { get; init; }
        public string LeaseToken { get; init; } = string.Empty;
        public DateTimeOffset LeaseExpiresAtUtc { get; init; }
    }

    private sealed class AgentAuthenticationException : Exception;
}
