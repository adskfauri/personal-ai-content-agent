using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using SocialAI.Worker.AI.Models;
using SocialAI.Worker.Data.Entities;
using SocialAI.Worker.Options;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.AI;

public sealed class CloudContentAnalyzer(
    IHttpClientFactory httpClientFactory,
    IOptions<AiOptions> options,
    HttpRetryExecutor retryExecutor,
    ILogger<CloudContentAnalyzer> logger) : IContentAnalyzer
{
    private readonly AiOptions _options = options.Value;
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true
    };

    public async Task<ContentAnalysisResult> AnalyzeAsync(
        IReadOnlyCollection<ActivityItem> activities,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(_options.ApiKey) || string.IsNullOrWhiteSpace(_options.Model))
        {
            throw new InvalidOperationException("AI:ApiKey and AI:Model must be configured before content generation.");
        }

        var promptItems = ActivityPreprocessor.Process(activities);
        if (promptItems.Count == 0)
        {
            throw new InvalidOperationException("No meaningful activity remained after preprocessing.");
        }

        var activityJson = JsonSerializer.Serialize(promptItems, JsonOptions);
        var requestBody = new
        {
            model = _options.Model,
            temperature = 0.2,
            response_format = new { type = "json_object" },
            messages = new object[]
            {
                new
                {
                    role = "system",
                    content = SystemPrompt
                },
                new
                {
                    role = "user",
                    content = $"Analyze these activities and return one JSON object only:\n{activityJson}"
                }
            }
        };

        var client = httpClientFactory.CreateClient(HttpClientNames.CloudLlm);
        var sendResult = await retryExecutor.SendAsync(
            client,
            () => CreateRequest(requestBody),
            "Cloud LLM content analysis",
            cancellationToken);
        using var response = sendResult.Response;
        var responseBody = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"Cloud LLM returned {(int)response.StatusCode}: {Limit(responseBody)}");
        }

        try
        {
            var envelope = JsonSerializer.Deserialize<ChatCompletionResponse>(responseBody, JsonOptions);
            var json = envelope?.Choices.FirstOrDefault()?.Message.Content;
            var result = string.IsNullOrWhiteSpace(json)
                ? null
                : JsonSerializer.Deserialize<ContentAnalysisResult>(json, JsonOptions);

            if (result is null ||
                string.IsNullOrWhiteSpace(result.Topic) ||
                string.IsNullOrWhiteSpace(result.ThreadsContent) ||
                string.IsNullOrWhiteSpace(result.XContent))
            {
                throw new JsonException("The model response did not contain the required fields.");
            }

            logger.LogInformation("AI analysis completed. Topic={Topic}, Score={Score}", result.Topic, result.Score);
            return result;
        }
        catch (JsonException exception)
        {
            logger.LogError(exception, "Cloud LLM returned invalid structured output.");
            throw;
        }
    }

    private HttpRequestMessage CreateRequest(object requestBody)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, _options.Endpoint)
        {
            Content = JsonContent.Create(requestBody)
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.ApiKey);
        return request;
    }

    private static string Limit(string value) => value.Length <= 1000 ? value : value[..1000];

    private const string SystemPrompt = """
        You select one SNS-worthy learning or development topic from personal development activity.
        Remove secrets, tokens, passwords, connection strings, private repository details, internal IPs,
        personal data, company-confidential system details, and unverifiable claims. Do not invent facts.
        Write natural Korean. threadsContent must be at most 500 characters and xContent at most 280 characters.
        Extract the real development experience, not a generic Q&A summary.
        Return JSON only with: topic, category, contentType, problem, learning, decision,
        summary, threadsContent, xContent, score, technicalValue, shareValue, marketingValue,
        novelty, privacyRisk, sourceReferences.
        All score fields are integers from 0 to 100. sourceReferences must contain only source ids
        or safe public references supplied in the input. Do not invent work, results, incidents,
        technologies, metrics, companies, repositories, or names.
        Threads text should begin with a readable 1-2 line hook, use natural Korean first-person
        retrospective tone, and avoid exaggerated marketing claims or clickbait.
        """;

    private sealed class ChatCompletionResponse
    {
        [JsonPropertyName("choices")]
        public List<Choice> Choices { get; init; } = [];
    }

    private sealed class Choice
    {
        [JsonPropertyName("message")]
        public Message Message { get; init; } = new();
    }

    private sealed class Message
    {
        [JsonPropertyName("content")]
        public string Content { get; init; } = string.Empty;
    }
}
