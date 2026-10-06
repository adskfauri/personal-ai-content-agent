using System.ComponentModel.DataAnnotations;

namespace SocialAI.Worker.Options;

public sealed class GitHubOptions
{
    public const string SectionName = "GitHub";

    [Required, Url]
    public string BaseUrl { get; init; } = "https://api.github.com/";

    public string UserName { get; init; } = string.Empty;

    public string Token { get; init; } = string.Empty;

    public bool IncludePrivateRepositories { get; init; }
}
