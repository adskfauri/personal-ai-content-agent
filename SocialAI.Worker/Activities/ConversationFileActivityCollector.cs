using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Data.Entities;
using SocialAI.Worker.Options;

namespace SocialAI.Worker.Activities;

public sealed class ChatGptActivityCollector(
    IOptions<ConversationImportOptions> options,
    TimeProvider timeProvider) : IActivityCollector
{
    public Task<IReadOnlyCollection<ActivityItem>> CollectAsync(
        DateTime fromUtc,
        DateTime toUtc,
        CancellationToken cancellationToken) =>
        ConversationFileImporter.ReadAsync(
            "ChatGPT",
            options.Value.Enabled ? options.Value.ChatGptPaths : [],
            fromUtc,
            toUtc,
            timeProvider,
            cancellationToken);
}

public sealed class CodexActivityCollector(
    IOptions<ConversationImportOptions> options,
    TimeProvider timeProvider) : IActivityCollector
{
    public Task<IReadOnlyCollection<ActivityItem>> CollectAsync(
        DateTime fromUtc,
        DateTime toUtc,
        CancellationToken cancellationToken) =>
        ConversationFileImporter.ReadAsync(
            "Codex",
            options.Value.Enabled ? options.Value.CodexPaths : [],
            fromUtc,
            toUtc,
            timeProvider,
            cancellationToken);
}

internal static class ConversationFileImporter
{
    public static async Task<IReadOnlyCollection<ActivityItem>> ReadAsync(
        string source,
        IReadOnlyCollection<string> configuredPaths,
        DateTime fromUtc,
        DateTime toUtc,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        var files = ExpandFiles(configuredPaths);
        var result = new List<ActivityItem>();
        foreach (var file in files)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var fileInfo = new FileInfo(file);
            if (fileInfo.Length > 10 * 1024 * 1024)
            {
                continue;
            }

            var extension = fileInfo.Extension.ToLowerInvariant();
            var text = await File.ReadAllTextAsync(file, cancellationToken);
            var imported = extension is ".md" or ".markdown" or ".txt"
                ? ParseMarkdown(source, file, text, fileInfo.LastWriteTimeUtc, timeProvider)
                : extension == ".jsonl"
                    ? ParseJsonLines(source, file, text, fileInfo.LastWriteTimeUtc, timeProvider)
                    : ParseJson(source, file, text, fileInfo.LastWriteTimeUtc, timeProvider);

            result.AddRange(imported.Where(x => x.ActivityDate.UtcDateTime >= fromUtc &&
                                                x.ActivityDate.UtcDateTime <= toUtc));
        }

        return result;
    }

    private static string[] ExpandFiles(IReadOnlyCollection<string> configuredPaths)
    {
        var files = new List<string>();
        foreach (var configuredPath in configuredPaths.Where(x => !string.IsNullOrWhiteSpace(x)))
        {
            var path = Environment.ExpandEnvironmentVariables(configuredPath);
            if (File.Exists(path))
            {
                files.Add(Path.GetFullPath(path));
                continue;
            }

            if (!Directory.Exists(path))
            {
                continue;
            }

            files.AddRange(Directory.EnumerateFiles(path, "*.*", SearchOption.AllDirectories)
                .Where(x => new[] { ".json", ".jsonl", ".md", ".markdown", ".txt" }
                    .Contains(Path.GetExtension(x), StringComparer.OrdinalIgnoreCase)));
        }

        return files.Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
    }

    private static IReadOnlyCollection<ActivityItem> ParseMarkdown(
        string source,
        string file,
        string text,
        DateTime fileDateUtc,
        TimeProvider timeProvider)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return [];
        }

        var title = text.Split('\n')
            .Select(x => x.Trim())
            .FirstOrDefault(x => x.StartsWith('#'))?
            .TrimStart('#', ' ')
            ?? Path.GetFileNameWithoutExtension(file);
        return [Create(source, file, title, text, new DateTimeOffset(fileDateUtc, TimeSpan.Zero), timeProvider)];
    }

    private static List<ActivityItem> ParseJsonLines(
        string source,
        string file,
        string text,
        DateTime fileDateUtc,
        TimeProvider timeProvider)
    {
        var result = new List<ActivityItem>();
        var lineNumber = 0;
        foreach (var line in text.Split('\n'))
        {
            lineNumber++;
            if (string.IsNullOrWhiteSpace(line))
            {
                continue;
            }

            try
            {
                using var document = JsonDocument.Parse(line);
                var message = ExtractMessage(document.RootElement);
                if (message.Text.Length == 0)
                {
                    continue;
                }

                var activityDate = ReadDate(document.RootElement)
                    ?? new DateTimeOffset(fileDateUtc, TimeSpan.Zero);
                result.Add(Create(
                    source,
                    $"{file}:{lineNumber}",
                    message.Role,
                    message.Text,
                    activityDate,
                    timeProvider));
            }
            catch (JsonException)
            {
                // Ignore malformed lines and continue importing the valid records.
            }
        }

        return result;
    }

    private static List<ActivityItem> ParseJson(
        string source,
        string file,
        string text,
        DateTime fileDateUtc,
        TimeProvider timeProvider)
    {
        try
        {
            using var document = JsonDocument.Parse(text);
            var result = new List<ActivityItem>();
            ParseJsonElement(document.RootElement, source, file, fileDateUtc, timeProvider, result);
            return result;
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static void ParseJsonElement(
        JsonElement element,
        string source,
        string file,
        DateTime fileDateUtc,
        TimeProvider timeProvider,
        ICollection<ActivityItem> result)
    {
        if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var child in element.EnumerateArray())
            {
                ParseJsonElement(child, source, file, fileDateUtc, timeProvider, result);
            }

            return;
        }

        if (element.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        var title = GetString(element, "title") ?? Path.GetFileNameWithoutExtension(file);
        var date = ReadDate(element) ?? new DateTimeOffset(fileDateUtc, TimeSpan.Zero);
        var messages = new List<string>();
        if (element.TryGetProperty("mapping", out var mapping) && mapping.ValueKind == JsonValueKind.Object)
        {
            foreach (var node in mapping.EnumerateObject())
            {
                if (node.Value.TryGetProperty("message", out var message))
                {
                    var extracted = ExtractMessage(message);
                    if (extracted.Text.Length > 0)
                    {
                        messages.Add($"{extracted.Role}: {extracted.Text}");
                        date = ReadDate(message) ?? date;
                    }
                }
            }
        }
        else if (element.TryGetProperty("messages", out var messageArray) &&
                 messageArray.ValueKind == JsonValueKind.Array)
        {
            foreach (var message in messageArray.EnumerateArray())
            {
                var extracted = ExtractMessage(message);
                if (extracted.Text.Length > 0)
                {
                    messages.Add($"{extracted.Role}: {extracted.Text}");
                }
            }
        }
        else
        {
            var extracted = ExtractMessage(element);
            if (extracted.Text.Length > 0)
            {
                messages.Add($"{extracted.Role}: {extracted.Text}");
            }
        }

        if (messages.Count > 0)
        {
            var content = string.Join(Environment.NewLine, messages);
            result.Add(Create(source, file, title, content, date, timeProvider));
            return;
        }

        foreach (var property in element.EnumerateObject())
        {
            if (property.Value.ValueKind is JsonValueKind.Array or JsonValueKind.Object)
            {
                ParseJsonElement(property.Value, source, file, fileDateUtc, timeProvider, result);
            }
        }
    }

    private static (string Role, string Text) ExtractMessage(JsonElement element)
    {
        var role = GetString(element, "role")
            ?? (element.TryGetProperty("author", out var author) ? GetString(author, "role") : null)
            ?? "conversation";
        var text = GetString(element, "content") ?? string.Empty;
        if (element.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Object)
        {
            if (content.TryGetProperty("parts", out var parts) && parts.ValueKind == JsonValueKind.Array)
            {
                text = string.Join(Environment.NewLine, parts.EnumerateArray()
                    .Where(x => x.ValueKind == JsonValueKind.String)
                    .Select(x => x.GetString())
                    .Where(x => !string.IsNullOrWhiteSpace(x)));
            }
            else
            {
                text = GetString(content, "text") ?? string.Empty;
            }
        }

        return (role, Limit(text, 6000));
    }

    private static DateTimeOffset? ReadDate(JsonElement element)
    {
        foreach (var name in new[] { "create_time", "created_at", "timestamp", "date" })
        {
            if (!element.TryGetProperty(name, out var value))
            {
                continue;
            }

            if (value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var unixSeconds))
            {
                return DateTimeOffset.FromUnixTimeSeconds((long)unixSeconds);
            }

            if (value.ValueKind == JsonValueKind.String &&
                DateTimeOffset.TryParse(value.GetString(), out var parsed))
            {
                return parsed;
            }
        }

        return null;
    }

    private static string? GetString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static ActivityItem Create(
        string source,
        string sourceFile,
        string title,
        string content,
        DateTimeOffset activityDate,
        TimeProvider timeProvider)
    {
        var sourceId = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{source}|{sourceFile}|{title}|{activityDate:O}|{content}"))).ToLowerInvariant();
        return new ActivityItem
        {
            Source = source,
            ActivityType = $"{source}Conversation",
            Title = Limit(title, 500),
            Content = Limit(content, 10000),
            SourceId = sourceId,
            SourceUrl = null,
            ActivityDate = activityDate,
            RegisteredAt = timeProvider.GetUtcNow()
        };
    }

    private static string Limit(string value, int maximumLength) =>
        value.Length <= maximumLength ? value : value[..maximumLength];
}
