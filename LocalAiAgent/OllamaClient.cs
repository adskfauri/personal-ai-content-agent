using System.Diagnostics;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SocialAI.LocalAiAgent;

public sealed class OllamaClient
{
    private readonly HttpClient _http;
    private readonly Uri _baseUri;
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public OllamaClient(HttpClient http, Uri baseUri)
    {
        if (baseUri.Scheme != Uri.UriSchemeHttp || !baseUri.IsLoopback || baseUri.Port != 11434)
            throw new ArgumentException("Ollama must bind to a loopback address on port 11434.", nameof(baseUri));
        _http = http;
        _baseUri = baseUri;
    }

    public async Task<IReadOnlyList<OllamaModel>> GetModelsAsync(CancellationToken cancellationToken)
    {
        using var response = await _http.GetAsync(new Uri(_baseUri, "/api/tags"), cancellationToken);
        response.EnsureSuccessStatusCode();
        var payload = await response.Content.ReadFromJsonAsync<TagsResponse>(JsonOptions, cancellationToken)
            ?? throw new InvalidDataException("Ollama model list was empty.");
        return (payload.Models ?? []).Where(model => !string.IsNullOrWhiteSpace(model.Name))
            .Select(model => new OllamaModel(model.Name!, Math.Max(0, model.Size),
                DateTimeOffset.TryParse(model.ModifiedAt, out var modified) ? modified : null))
            .ToArray();
    }

    public async Task<OllamaGeneration> GenerateAsync(AgentJob job, CancellationToken cancellationToken)
    {
        var models = await GetModelsAsync(cancellationToken);
        if (!models.Any(model => string.Equals(model.ModelId, job.ModelId, StringComparison.Ordinal)))
            throw new OllamaModelMissingException(job.ModelId);

        var loadedBefore = await GetLoadedModelAsync(job.ModelId, cancellationToken);
        var processBefore = ReadOllamaProcesses();
        var stopwatch = Stopwatch.StartNew();
        using var response = await _http.PostAsJsonAsync(new Uri(_baseUri, "/api/chat"), new
        {
            model = job.ModelId,
            messages = new[] { new { role = "user", content = job.Prompt } },
            // Gemma 4 can spend a short output budget entirely in its hidden thinking channel,
            // leaving message.content empty. Agent jobs need a user-facing result in content.
            think = false,
            stream = false,
            keep_alive = "5m",
            options = new { num_predict = job.MaxTokens, temperature = job.Temperature },
        }, JsonOptions, cancellationToken);
        if (!response.IsSuccessStatusCode) throw new OllamaHttpException((int)response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<ChatResponse>(JsonOptions, cancellationToken)
            ?? throw new InvalidDataException("Ollama response was empty.");
        stopwatch.Stop();
        var text = payload.Message?.Content?.Trim();
        if (string.IsNullOrWhiteSpace(text)) throw new InvalidDataException("Ollama returned no generated text.");

        var processAfter = ReadOllamaProcesses();
        var wallMs = Math.Max(1, stopwatch.Elapsed.TotalMilliseconds);
        double? cpuPercent = processBefore.CpuTime is not null && processAfter.CpuTime is not null
            ? Math.Clamp((processAfter.CpuTime.Value - processBefore.CpuTime.Value).TotalMilliseconds / wallMs / Environment.ProcessorCount * 100, 0, 100)
            : null;
        var evalDuration = payload.EvalDuration;
        double? tokensPerSecond = payload.EvalCount is > 0 && evalDuration is > 0
            ? payload.EvalCount.Value / (evalDuration.Value / 1_000_000_000d)
            : null;
        var metrics = new OllamaMetrics(
            ToMilliseconds(payload.LoadDuration),
            ToMilliseconds(payload.TotalDuration) ?? wallMs,
            payload.EvalCount,
            tokensPerSecond,
            cpuPercent,
            MaxNullable(processBefore.WorkingSetBytes, processAfter.WorkingSetBytes),
            loadedBefore.HasGpuMemory,
            loadedBefore.IsLoaded == false);
        return new OllamaGeneration(text, metrics);
    }

    private async Task<LoadedModelState> GetLoadedModelAsync(string modelId, CancellationToken cancellationToken)
    {
        try
        {
            using var response = await _http.GetAsync(new Uri(_baseUri, "/api/ps"), cancellationToken);
            if (!response.IsSuccessStatusCode) return new LoadedModelState(null, null);
            var payload = await response.Content.ReadFromJsonAsync<PsResponse>(JsonOptions, cancellationToken);
            var model = payload?.Models?.FirstOrDefault(item => string.Equals(item.Name, modelId, StringComparison.Ordinal));
            return model is null ? new LoadedModelState(false, null) : new LoadedModelState(true, model.SizeVram > 0);
        }
        catch (HttpRequestException) { return new LoadedModelState(null, null); }
        catch (TaskCanceledException) when (!cancellationToken.IsCancellationRequested) { return new LoadedModelState(null, null); }
    }

    private static ProcessSnapshot ReadOllamaProcesses()
    {
        try
        {
            var processes = Process.GetProcessesByName("ollama")
                .Concat(Process.GetProcessesByName("ollama_llama_server"))
                .DistinctBy(process => process.Id).ToArray();
            if (processes.Length == 0) return new ProcessSnapshot(null, null);
            try
            {
                return new ProcessSnapshot(processes.Aggregate(TimeSpan.Zero, (sum, process) => sum + SafeCpuTime(process)),
                    processes.Aggregate(0L, (sum, process) => sum + SafeWorkingSet(process)));
            }
            finally { foreach (var process in processes) process.Dispose(); }
        }
        catch (System.ComponentModel.Win32Exception) { return new ProcessSnapshot(null, null); }
        catch (InvalidOperationException) { return new ProcessSnapshot(null, null); }
    }

    private static TimeSpan SafeCpuTime(Process process) { try { return process.TotalProcessorTime; } catch (InvalidOperationException) { return TimeSpan.Zero; } }
    private static long SafeWorkingSet(Process process) { try { return process.WorkingSet64; } catch (InvalidOperationException) { return 0; } }
    private static double? ToMilliseconds(long? nanoseconds) => nanoseconds is null ? null : nanoseconds.Value / 1_000_000d;
    private static long? MaxNullable(long? left, long? right) => left is null ? right : right is null ? left : Math.Max(left.Value, right.Value);

    private sealed record LoadedModelState(bool? IsLoaded, bool? HasGpuMemory);
    private sealed record ProcessSnapshot(TimeSpan? CpuTime, long? WorkingSetBytes);

    private sealed class TagsResponse { public List<TagModel>? Models { get; init; } }
    private sealed class TagModel { public string? Name { get; init; } [JsonPropertyName("modified_at")] public string? ModifiedAt { get; init; } public long Size { get; init; } }
    private sealed class PsResponse { public List<RunningModel>? Models { get; init; } }
    private sealed class RunningModel { public string? Name { get; init; } [JsonPropertyName("size_vram")] public long SizeVram { get; init; } }
    private sealed class ChatResponse
    {
        public ChatMessage? Message { get; init; }
        [JsonPropertyName("total_duration")] public long? TotalDuration { get; init; }
        [JsonPropertyName("load_duration")] public long? LoadDuration { get; init; }
        [JsonPropertyName("eval_count")] public int? EvalCount { get; init; }
        [JsonPropertyName("eval_duration")] public long? EvalDuration { get; init; }
    }
    private sealed class ChatMessage { public string? Content { get; init; } }
}

public sealed class OllamaModelMissingException(string modelId) : Exception("Requested model is not installed: " + modelId);
public sealed class OllamaHttpException(int statusCode) : Exception("Ollama returned HTTP " + statusCode)
{
    public int StatusCode { get; } = statusCode;
}
