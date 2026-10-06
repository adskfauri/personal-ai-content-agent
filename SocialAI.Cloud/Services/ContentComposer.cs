using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Options;
using SocialAI.Cloud.Domain;
using SocialAI.Cloud.Options;
using SocialAI.Cloud.Storage;

namespace SocialAI.Cloud.Services;

public interface IContentComposer
{
    Task<string> ComposeAsync(
        IReadOnlyCollection<string> evidence,
        string purpose,
        string? style,
        CancellationToken cancellationToken);
}

public sealed class ContentComposer(
    IHttpClientFactory httpClientFactory,
    IOptions<OpenAiOptions> options,
    ICloudStore store,
    TimeProvider timeProvider) : IContentComposer
{
    private readonly OpenAiOptions _options = options.Value;

    public async Task<string> ComposeAsync(
        IReadOnlyCollection<string> evidence,
        string purpose,
        string? style,
        CancellationToken cancellationToken)
    {
        if (evidence.Count == 0)
        {
            throw new InvalidOperationException("At least one source item is required.");
        }

        if (string.IsNullOrWhiteSpace(_options.ApiKey) || string.IsNullOrWhiteSpace(_options.Model))
        {
            return BuildEvidenceOnlyDraft(evidence, style);
        }

        var request = new HttpRequestMessage(HttpMethod.Post, _options.Endpoint)
        {
            Content = JsonContent.Create(new
            {
                model = _options.Model,
                temperature = 0.2,
                messages = new object[]
                {
                    new
                    {
                        role = "system",
                        content = """
                            Write one Korean Threads post using only supplied evidence. Start with a natural 1-2 line hook.
                            Structure it around problem, thought process, decision, result if explicitly present, and learning.
                            Never invent companies, incidents, metrics, technologies, results, or experience.
                            Do not expose names, repositories, internal URLs, database identifiers, tickets, tokens, or personal data.
                            Avoid clickbait and exaggerated marketing. Keep it under 500 characters. Return plain text only.
                            """
                    },
                    new
                    {
                        role = "user",
                        content = $"Purpose: {purpose}\nStyle: {style ?? "natural developer story"}\nEvidence:\n{string.Join("\n---\n", evidence)}"
                    }
                }
            })
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.ApiKey);

        var response = await httpClientFactory.CreateClient("OpenAI").SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
        var content = document.RootElement
            .GetProperty("choices")[0]
            .GetProperty("message")
            .GetProperty("content")
            .GetString();
        if (string.IsNullOrWhiteSpace(content))
        {
            throw new InvalidOperationException("The content provider returned an empty response.");
        }

        await store.AddUsageAsync(new UsageRecord(
            Guid.NewGuid().ToString("N"),
            DateOnly.FromDateTime(timeProvider.GetUtcNow().UtcDateTime),
            "OpenAI",
            _options.Model,
            ReadUsage(document.RootElement, "prompt_tokens"),
            ReadUsage(document.RootElement, "completion_tokens"),
            0,
            purpose,
            timeProvider.GetUtcNow()), cancellationToken);
        return content.Trim();
    }

    private static int ReadUsage(JsonElement root, string propertyName) =>
        root.TryGetProperty("usage", out var usage) &&
        usage.TryGetProperty(propertyName, out var value) &&
        value.TryGetInt32(out var result)
            ? result
            : 0;

    private static string BuildEvidenceOnlyDraft(IReadOnlyCollection<string> evidence, string? style)
    {
        var joined = string.Join("\n\n", evidence.Where(x => !string.IsNullOrWhiteSpace(x)));
        var limited = joined.Length <= 430 ? joined : joined[..430];
        var hook = style switch
        {
            "short" => "오늘 작업에서 하나를 분명히 배웠다.",
            "technical" => "구현보다 먼저 구조를 이해해야 하는 순간이 있었다.",
            "marketing" => "작은 개발 경험도 기록하면 다음 선택의 근거가 된다.",
            _ => "오늘 작업에서 놓치기 쉬운 한 가지를 다시 봤다."
        };
        return $"{hook}\n\n{limited}";
    }
}
