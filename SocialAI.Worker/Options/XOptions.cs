using System.ComponentModel.DataAnnotations;

namespace SocialAI.Worker.Options;

public sealed class XOptions
{
    public const string SectionName = "X";

    [Required, Url]
    public string BaseUrl { get; init; } = "https://api.x.com/";

    public string ClientId { get; init; } = string.Empty;
    public string ClientSecret { get; init; } = string.Empty;
    public string AccessToken { get; init; } = string.Empty;

    [Range(1, 10000)]
    public int MaxContentLength { get; init; } = 280;
}
