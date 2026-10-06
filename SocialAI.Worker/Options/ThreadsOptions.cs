using System.ComponentModel.DataAnnotations;

namespace SocialAI.Worker.Options;

public sealed class ThreadsOptions
{
    public const string SectionName = "Threads";

    [Required, Url]
    public string BaseUrl { get; init; } = "https://graph.threads.net/";

    public string ApiVersion { get; init; } = string.Empty;

    public string ClientId { get; init; } = string.Empty;
    public string ClientSecret { get; init; } = string.Empty;
    public string AccessToken { get; init; } = string.Empty;

    [Range(1, 10000)]
    public int MaxContentLength { get; init; } = 500;
}
