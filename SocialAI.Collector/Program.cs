using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

var settings = CollectorSettings.Load();
var collector = new CodexIncrementalCollector(settings);
var result = await collector.RunAsync(CancellationToken.None);
Console.WriteLine($"ScannedFiles={result.ScannedFiles} Uploaded={result.Uploaded} Blocked={result.Blocked} Failed={result.Failed}");
return result.Failed == 0 ? 0 : 1;

internal sealed record CollectorSettings(
    string ApiUrl,
    string CollectorKey,
    string CodexSessionsPath,
    string ChatGptExportPath,
    string StatePath,
    bool DryRun,
    int RecentDays)
{
    public static CollectorSettings Load()
    {
        var userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var localData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return new CollectorSettings(
            Environment.GetEnvironmentVariable("SOCIALAI_API_URL") ?? string.Empty,
            Environment.GetEnvironmentVariable("SOCIALAI_COLLECTOR_KEY") ?? string.Empty,
            Environment.GetEnvironmentVariable("SOCIALAI_CODEX_PATH") ?? Path.Combine(userProfile, ".codex", "sessions"),
            Environment.GetEnvironmentVariable("SOCIALAI_CHATGPT_EXPORT_PATH") ?? string.Empty,
            Environment.GetEnvironmentVariable("SOCIALAI_STATE_PATH") ?? Path.Combine(localData, "SocialAI", "collector-state.json"),
            !IsUploadMode(Environment.GetEnvironmentVariable("SOCIALAI_COLLECTOR_MODE")),
            int.TryParse(Environment.GetEnvironmentVariable("SOCIALAI_RECENT_DAYS"), out var recentDays) && recentDays >= 0 ? recentDays : 30);
    }

    private static bool IsUploadMode(string? mode) =>
        string.Equals(mode, "UPLOAD", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(mode, "LIVE", StringComparison.OrdinalIgnoreCase);
}

internal sealed class CodexIncrementalCollector(CollectorSettings settings)
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    public async Task<CollectorResult> RunAsync(CancellationToken cancellationToken)
    {
        if (!Directory.Exists(settings.CodexSessionsPath) && string.IsNullOrWhiteSpace(settings.ChatGptExportPath))
        {
            throw new DirectoryNotFoundException(settings.CodexSessionsPath);
        }

        if (!settings.DryRun && (string.IsNullOrWhiteSpace(settings.ApiUrl) || string.IsNullOrWhiteSpace(settings.CollectorKey)))
        {
            throw new InvalidOperationException("UPLOAD mode requires SOCIALAI_API_URL and SOCIALAI_COLLECTOR_KEY.");
        }

        var state = await LoadStateAsync(cancellationToken);
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        if (!string.IsNullOrWhiteSpace(settings.CollectorKey))
        {
            client.DefaultRequestHeaders.Add("X-SocialAI-Key", settings.CollectorKey);
        }

        // 0 = deliberate full backfill. Default = 30 days to survive an offline PC without importing years of sessions.
        var cutoff = settings.RecentDays == 0 ? DateTime.MinValue : DateTime.UtcNow.AddDays(-settings.RecentDays);
        var files = Directory.Exists(settings.CodexSessionsPath)
            ? Directory.EnumerateFiles(settings.CodexSessionsPath, "*.jsonl", SearchOption.AllDirectories)
            .Select(path => new FileInfo(path))
            .Where(file => file.LastWriteTimeUtc >= cutoff)
            .OrderBy(file => file.LastWriteTimeUtc)
            .ToArray()
            : [];
        var uploaded = 0;
        var blocked = 0;
        var failed = 0;
        foreach (var file in files)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var offset = state.Offsets.GetValueOrDefault(file.FullName);
            if (offset > file.Length)
            {
                offset = 0;
            }

            var completed = true;
            var batch = await ReadCompleteJsonlLinesAsync(file.FullName, offset, cancellationToken);
            foreach (var line in batch.Lines)
            {
                var message = TryExtractMessage(line);
                if (message is null)
                {
                    continue;
                }

                var sanitized = LocalSanitizer.Sanitize(message.Value.Text);
                if (string.IsNullOrWhiteSpace(sanitized))
                {
                    blocked++;
                    continue;
                }

                var sourceId = Hash($"{file.FullName}|{message.Value.Id}|{sanitized}");
                var request = new ActivityUpload(
                    sourceId,
                    "CODEX",
                    sourceId,
                    message.Value.CreatedAtUtc,
                    BuildTitle(sanitized),
                    Limit(sanitized, 6000),
                    Classify(sanitized),
                    message.Value.CorrelationId);
                if (settings.DryRun)
                {
                    uploaded++;
                    continue;
                }

                using var response = await client.PostAsJsonAsync(
                    new Uri(new Uri(settings.ApiUrl.TrimEnd('/') + "/"), "api/activities"),
                    request,
                    JsonOptions,
                    cancellationToken);
                if (response.IsSuccessStatusCode)
                {
                    uploaded++;
                    continue;
                }

                if ((int)response.StatusCode == 422)
                {
                    blocked++;
                    continue;
                }

                failed++;
                completed = false;
                break;
            }

            // A rehearsal must never consume the incremental cursor. The same
            // records still need to be available when the operator switches to LIVE.
            if (completed && !settings.DryRun)
            {
                state.Offsets[file.FullName] = batch.NextOffset;
            }
        }

        var chatGpt = await CollectChatGptExportAsync(client, state, cancellationToken);
        uploaded += chatGpt.Uploaded;
        blocked += chatGpt.Blocked;
        failed += chatGpt.Failed;

        if (!settings.DryRun)
        {
            await SaveStateAsync(state, cancellationToken);
            await ReportSourceStatusAsync(client, uploaded, failed, cancellationToken);
        }
        return new CollectorResult(files.Length + chatGpt.ScannedFiles, uploaded, blocked, failed);
    }

    private async Task<CollectorResult> CollectChatGptExportAsync(
        HttpClient client,
        CollectorState state,
        CancellationToken cancellationToken)
    {
        var exportFiles = ResolveChatGptFiles();
        var uploaded = 0;
        var blocked = 0;
        var failed = 0;
        foreach (var file in exportFiles)
        {
            if (!settings.DryRun && state.Offsets.GetValueOrDefault(file.FullName) == file.Length)
            {
                continue;
            }

            try
            {
                await using var stream = new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.Read);
                using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
                foreach (var message in ExtractChatGptMessages(document.RootElement))
                {
                    var sanitized = LocalSanitizer.Sanitize(message.Text);
                    if (string.IsNullOrWhiteSpace(sanitized))
                    {
                        blocked++;
                        continue;
                    }

                    var sourceId = Hash($"{file.FullName}|{message.Id}|{sanitized}");
                    var request = new ActivityUpload(
                        sourceId,
                        "CHATGPT_EXPORT",
                        sourceId,
                        message.CreatedAtUtc,
                        BuildTitle(sanitized),
                        Limit(sanitized, 6000),
                        Classify(sanitized),
                        message.CorrelationId);
                    if (settings.DryRun)
                    {
                        uploaded++;
                        continue;
                    }

                    using var response = await client.PostAsJsonAsync(
                        new Uri(new Uri(settings.ApiUrl.TrimEnd('/') + "/"), "api/activities"),
                        request,
                        JsonOptions,
                        cancellationToken);
                    if (response.IsSuccessStatusCode)
                    {
                        uploaded++;
                    }
                    else if ((int)response.StatusCode == 422)
                    {
                        blocked++;
                    }
                    else
                    {
                        failed++;
                        break;
                    }
                }

                if (!settings.DryRun && failed == 0)
                {
                    state.Offsets[file.FullName] = file.Length;
                }
            }
            catch (JsonException)
            {
                failed++;
            }
        }

        return new CollectorResult(exportFiles.Length, uploaded, blocked, failed);
    }

    private FileInfo[] ResolveChatGptFiles()
    {
        if (string.IsNullOrWhiteSpace(settings.ChatGptExportPath))
        {
            return [];
        }

        if (File.Exists(settings.ChatGptExportPath))
        {
            return [new FileInfo(settings.ChatGptExportPath)];
        }

        if (!Directory.Exists(settings.ChatGptExportPath))
        {
            return [];
        }

        return Directory.EnumerateFiles(settings.ChatGptExportPath, "conversations.json", SearchOption.AllDirectories)
            .Select(path => new FileInfo(path))
            .ToArray();
    }

    private static IEnumerable<ExtractedMessage> ExtractChatGptMessages(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Array)
        {
            yield break;
        }

        foreach (var conversation in root.EnumerateArray())
        {
            var conversationId = conversation.TryGetProperty("id", out var idValue)
                ? idValue.GetString()
                : null;
            if (!conversation.TryGetProperty("mapping", out var mapping) || mapping.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            foreach (var node in mapping.EnumerateObject())
            {
                if (!node.Value.TryGetProperty("message", out var message) || message.ValueKind != JsonValueKind.Object ||
                    !message.TryGetProperty("author", out var author) ||
                    !author.TryGetProperty("role", out var roleValue) ||
                    roleValue.GetString() is not ("user" or "assistant") ||
                    !message.TryGetProperty("content", out var content) ||
                    !content.TryGetProperty("parts", out var parts) || parts.ValueKind != JsonValueKind.Array)
                {
                    continue;
                }

                var text = string.Join(
                    Environment.NewLine,
                    parts.EnumerateArray()
                        .Where(part => part.ValueKind == JsonValueKind.String)
                        .Select(part => part.GetString())
                        .Where(part => !string.IsNullOrWhiteSpace(part)));
                if (string.IsNullOrWhiteSpace(text))
                {
                    continue;
                }

                var messageId = message.TryGetProperty("id", out var messageIdValue)
                    ? messageIdValue.GetString() ?? node.Name
                    : node.Name;
                var createdAt = message.TryGetProperty("create_time", out var createTime) &&
                                createTime.TryGetDouble(out var unixSeconds)
                    ? DateTimeOffset.FromUnixTimeMilliseconds((long)(unixSeconds * 1000))
                    : DateTimeOffset.UtcNow;
                yield return new ExtractedMessage(messageId, text, createdAt, conversationId);
            }
        }
    }

    private async Task<CollectorState> LoadStateAsync(CancellationToken cancellationToken)
    {
        if (!File.Exists(settings.StatePath))
        {
            return new CollectorState();
        }

        await using var stream = File.OpenRead(settings.StatePath);
        return await JsonSerializer.DeserializeAsync<CollectorState>(stream, JsonOptions, cancellationToken)
            ?? new CollectorState();
    }

    private async Task SaveStateAsync(CollectorState state, CancellationToken cancellationToken)
    {
        var directory = Path.GetDirectoryName(settings.StatePath)
            ?? throw new InvalidOperationException("Collector state directory could not be resolved.");
        Directory.CreateDirectory(directory);
        var temporaryPath = settings.StatePath + ".tmp";
        await using (var stream = File.Create(temporaryPath))
        {
            await JsonSerializer.SerializeAsync(stream, state, JsonOptions, cancellationToken);
        }
        File.Move(temporaryPath, settings.StatePath, true);
    }

    private async Task ReportSourceStatusAsync(
        HttpClient client,
        int uploaded,
        int failed,
        CancellationToken cancellationToken)
    {
        try
        {
            var report = new SourceStatusReport(
                "Codex",
                uploaded,
                failed > 0 ? $"{failed}건 전송 실패" : null,
                failed);
            using var response = await client.PostAsJsonAsync(
                new Uri(new Uri(settings.ApiUrl.TrimEnd('/') + "/"), "api/sources/report"),
                report,
                JsonOptions,
                cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                Console.Error.WriteLine($"수집 상태 보고 실패: HTTP {(int)response.StatusCode}");
            }
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException)
        {
            Console.Error.WriteLine($"수집 상태 보고 실패: {exception.Message}");
        }
    }

    private static async Task<JsonlBatch> ReadCompleteJsonlLinesAsync(
        string path,
        long offset,
        CancellationToken cancellationToken)
    {
        const int maximumBatchBytes = 8 * 1024 * 1024;
        await using var stream = new FileStream(
            path,
            FileMode.Open,
            FileAccess.Read,
            FileShare.ReadWrite | FileShare.Delete);
        if (offset >= stream.Length)
        {
            return new JsonlBatch([], offset);
        }

        stream.Seek(offset, SeekOrigin.Begin);
        var bytesToRead = (int)Math.Min(maximumBatchBytes, stream.Length - offset);
        var buffer = new byte[bytesToRead];
        var read = 0;
        while (read < bytesToRead)
        {
            var count = await stream.ReadAsync(buffer.AsMemory(read, bytesToRead - read), cancellationToken);
            if (count == 0) break;
            read += count;
        }

        if (read == 0)
        {
            return new JsonlBatch([], offset);
        }

        var lastNewLine = Array.LastIndexOf(buffer, (byte)'\n', read - 1, read);
        if (lastNewLine < 0)
        {
            return new JsonlBatch([], offset);
        }

        var text = Encoding.UTF8.GetString(buffer, 0, lastNewLine + 1);
        var lines = text.Split('\n', StringSplitOptions.RemoveEmptyEntries)
            .Select(line => line.TrimEnd('\r'))
            .Where(line => !string.IsNullOrWhiteSpace(line))
            .ToArray();
        return new JsonlBatch(lines, offset + lastNewLine + 1);
    }

    private static ExtractedMessage? TryExtractMessage(string line)
    {
        try
        {
            using var document = JsonDocument.Parse(line);
            var root = document.RootElement;
            if (!root.TryGetProperty("type", out var outerType) || outerType.GetString() != "response_item" ||
                !root.TryGetProperty("payload", out var payload) ||
                !payload.TryGetProperty("type", out var payloadType) || payloadType.GetString() != "message" ||
                !payload.TryGetProperty("role", out var roleElement))
            {
                return null;
            }

            var role = roleElement.GetString();
            if (role is not ("user" or "assistant") || !payload.TryGetProperty("content", out var content))
            {
                return null;
            }

            var texts = content.ValueKind == JsonValueKind.Array
                ? content.EnumerateArray()
                    .SelectMany(ReadTextValues)
                    .Where(value => !string.IsNullOrWhiteSpace(value))
                    .ToArray()
                : [];
            if (texts.Length == 0)
            {
                return null;
            }

            var id = payload.TryGetProperty("id", out var idElement)
                ? idElement.GetString() ?? Guid.NewGuid().ToString("N")
                : Guid.NewGuid().ToString("N");
            var createdAt = root.TryGetProperty("timestamp", out var timestamp) &&
                            DateTimeOffset.TryParse(timestamp.GetString(), out var parsed)
                ? parsed
                : DateTimeOffset.UtcNow;
            var correlationId = payload.TryGetProperty("turn_id", out var turnId)
                ? turnId.GetString()
                : null;
            return new ExtractedMessage(id, string.Join(Environment.NewLine, texts), createdAt, correlationId);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static IEnumerable<string> ReadTextValues(JsonElement item)
    {
        foreach (var property in new[] { "text", "input_text", "output_text" })
        {
            if (item.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String)
            {
                yield return value.GetString() ?? string.Empty;
            }
        }
    }

    private static string Classify(string value)
    {
        if (ContainsAny(value, "AI", "GPT", "Codex", "LLM")) return "AIUsage";
        if (ContainsAny(value, "SQL", "DB", "database", "architecture", "설계")) return "Architecture";
        if (ContainsAny(value, "오류", "버그", "error", "exception")) return "ProblemSolving";
        if (ContainsAny(value, "Git", "merge", "branch")) return "DevTip";
        return "Learning";
    }

    private static bool ContainsAny(string value, params string[] terms) =>
        terms.Any(term => value.Contains(term, StringComparison.OrdinalIgnoreCase));

    private static string BuildTitle(string value)
    {
        var firstLine = value.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries).FirstOrDefault() ?? "Codex activity";
        return Limit(firstLine, 160);
    }

    private static string Hash(string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();

    private static string Limit(string value, int maxLength) =>
        value.Length <= maxLength ? value : value[..maxLength];
}

internal static partial class LocalSanitizer
{
    public static string Sanitize(string value)
    {
        var result = SecretRegex().Replace(value, "[SECRET]");
        result = EmailRegex().Replace(result, "[EMAIL]");
        result = PrivateIpRegex().Replace(result, "[PRIVATE_IP]");
        result = PhoneRegex().Replace(result, "[PHONE]");
        result = InternalUrlRegex().Replace(result, "[INTERNAL_URL]");
        result = ConnectionStringRegex().Replace(result, "[CONNECTION_STRING]");
        result = InternalIdentifierRegex().Replace(result, "[INTERNAL_IDENTIFIER]");
        return result;
    }

    [GeneratedRegex(@"(?i)\b(?:sk-[A-Za-z0-9_-]{16,}|gh[opusr]_[A-Za-z0-9]{20,}|bearer\s+[A-Za-z0-9._~-]{16,}|(?:api[_-]?key|token|password|secret)\s*[:=]\s*[^\s;]{8,})")]
    private static partial Regex SecretRegex();

    [GeneratedRegex(@"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", RegexOptions.IgnoreCase)]
    private static partial Regex EmailRegex();

    [GeneratedRegex(@"\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b")]
    private static partial Regex PrivateIpRegex();

    [GeneratedRegex(@"(?<!\d)(?:01[016789][- .]?\d{3,4}[- .]?\d{4}|0\d{1,2}[- .]?\d{3,4}[- .]?\d{4})(?!\d)")]
    private static partial Regex PhoneRegex();

    [GeneratedRegex(@"(?i)https?://(?:localhost|[^/\s]*\.(?:local|internal|corp))(?:/[^\s]*)?")]
    private static partial Regex InternalUrlRegex();

    [GeneratedRegex(@"(?i)(?:server|data source)\s*=.*?(?:password|pwd)\s*=.*?(?:;|$)")]
    private static partial Regex ConnectionStringRegex();

    [GeneratedRegex(@"(?i)\b(?:dbo\.)?(?:usp?|sp|proc|tbl|table)_[A-Za-z0-9_]+\b")]
    private static partial Regex InternalIdentifierRegex();
}

internal sealed class CollectorState
{
    public Dictionary<string, long> Offsets { get; init; } = new(StringComparer.OrdinalIgnoreCase);
}

internal readonly record struct ExtractedMessage(
    string Id,
    string Text,
    DateTimeOffset CreatedAtUtc,
    string? CorrelationId);

internal sealed record JsonlBatch(string[] Lines, long NextOffset);

internal sealed record ActivityUpload(
    string Id,
    string SourceType,
    string SourceId,
    DateTimeOffset CreatedAtUtc,
    string Title,
    string Content,
    string Category,
    string? CorrelationId);

internal sealed record SourceStatusReport(string SourceType, int LastItemCount, string? Error, int PendingCount);

internal sealed record CollectorResult(int ScannedFiles, int Uploaded, int Blocked, int Failed);
