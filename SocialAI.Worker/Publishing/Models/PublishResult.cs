namespace SocialAI.Worker.Publishing.Models;

public sealed record PublishResult(
    bool Success,
    string? RemotePostId,
    int? HttpStatusCode,
    string? ErrorMessage,
    int RetryCount)
{
    public bool Uncertain { get; init; }
    public static PublishResult Succeeded(string remotePostId, int httpStatusCode, int retryCount) =>
        new(true, remotePostId, httpStatusCode, null, retryCount);

    public static PublishResult Failed(int? httpStatusCode, string errorMessage, int retryCount) =>
        new(false, null, httpStatusCode, errorMessage, retryCount);
}
