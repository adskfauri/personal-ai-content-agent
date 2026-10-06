using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Data.Entities;
using SocialAI.Worker.Options;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Activities;

public sealed class GitHubActivityCollector(
    IHttpClientFactory httpClientFactory,
    IOptions<GitHubOptions> options,
    HttpRetryExecutor retryExecutor,
    TimeProvider timeProvider,
    ILogger<GitHubActivityCollector> logger) : IActivityCollector
{
    private readonly GitHubOptions _options = options.Value;

    public async Task<IReadOnlyCollection<ActivityItem>> CollectAsync(
        DateTime fromUtc,
        DateTime toUtc,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(_options.UserName))
        {
            logger.LogWarning("GitHub collection skipped because GitHub:UserName is not configured.");
            return [];
        }

        var client = httpClientFactory.CreateClient(HttpClientNames.GitHub);
        var relativeUrl = $"users/{Uri.EscapeDataString(_options.UserName)}/events?per_page=100";
        var result = await retryExecutor.SendAsync(
            client,
            () => CreateRequest(relativeUrl),
            "GitHub activity collection",
            cancellationToken);
        using var response = result.Response;

        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            throw new HttpRequestException($"GitHub API returned {(int)response.StatusCode}: {Limit(body)}");
        }

        var events = await response.Content.ReadFromJsonAsync<List<GitHubEvent>>(cancellationToken: cancellationToken) ?? [];
        var fromOffset = new DateTimeOffset(DateTime.SpecifyKind(fromUtc, DateTimeKind.Utc));
        var toOffset = new DateTimeOffset(DateTime.SpecifyKind(toUtc, DateTimeKind.Utc));

        return events
            .Where(x => x.CreatedAt >= fromOffset && x.CreatedAt <= toOffset)
            .Where(x => _options.IncludePrivateRepositories || x.IsPublic)
            .Where(x => SupportedEventTypes.Contains(x.Type))
            .Select(Map)
            .ToArray();
    }

    private HttpRequestMessage CreateRequest(string relativeUrl)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, relativeUrl);
        request.Headers.UserAgent.ParseAdd("SocialAI/1.0");
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        request.Headers.Add("X-GitHub-Api-Version", "2022-11-28");
        if (!string.IsNullOrWhiteSpace(_options.Token))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.Token);
        }

        return request;
    }

    private ActivityItem Map(GitHubEvent githubEvent)
    {
        var repository = githubEvent.Repository?.Name ?? "unknown repository";
        var action = githubEvent.Payload.TryGetProperty("action", out var actionElement)
            ? actionElement.GetString()
            : null;

        return new ActivityItem
        {
            Source = "GitHub",
            ActivityType = githubEvent.Type.Replace("Event", string.Empty, StringComparison.Ordinal),
            Title = string.IsNullOrWhiteSpace(action)
                ? $"{githubEvent.Type} in {repository}"
                : $"{action} {githubEvent.Type} in {repository}",
            Content = githubEvent.Payload.GetRawText(),
            SourceId = githubEvent.Id,
            SourceUrl = $"https://github.com/{repository}",
            ActivityDate = githubEvent.CreatedAt,
            RegisteredAt = timeProvider.GetUtcNow()
        };
    }

    private static string Limit(string value) => value.Length <= 1000 ? value : value[..1000];

    private static readonly HashSet<string> SupportedEventTypes =
    [
        "PushEvent",
        "PullRequestEvent",
        "IssuesEvent",
        "CreateEvent",
        "DeleteEvent",
        "ReleaseEvent"
    ];

    private sealed class GitHubEvent
    {
        [JsonPropertyName("id")]
        public string Id { get; init; } = string.Empty;

        [JsonPropertyName("type")]
        public string Type { get; init; } = string.Empty;

        [JsonPropertyName("public")]
        public bool IsPublic { get; init; }

        [JsonPropertyName("repo")]
        public GitHubRepository? Repository { get; init; }

        [JsonPropertyName("payload")]
        public JsonElement Payload { get; init; }

        [JsonPropertyName("created_at")]
        public DateTimeOffset CreatedAt { get; init; }
    }

    private sealed class GitHubRepository
    {
        [JsonPropertyName("name")]
        public string Name { get; init; } = string.Empty;
    }
}
