using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Options;
using SocialAI.Worker.Publishing.Models;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Publishing;

public sealed class ThreadsPublisher(
    IHttpClientFactory httpClientFactory,
    IOptions<ThreadsOptions> options,
    HttpRetryExecutor retryExecutor,
    ILogger<ThreadsPublisher> logger) : ISocialPublisher
{
    private readonly ThreadsOptions _options = options.Value;

    public string Platform => "Threads";

    public async Task<PublishResult> PublishAsync(string content, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(_options.AccessToken))
        {
            return PublishResult.Failed(null, "Threads:AccessToken is not configured.", 0);
        }

        try
        {
            var client = httpClientFactory.CreateClient(HttpClientNames.Threads);
            var createResult = await retryExecutor.SendAsync(
                client,
                () => CreateContainerRequest(content),
                "Threads container creation",
                cancellationToken);
            using var createResponse = createResult.Response;
            var createBody = await createResponse.Content.ReadAsStringAsync(cancellationToken);
            if (!createResponse.IsSuccessStatusCode)
            {
                return Failure(createResponse, createBody, createResult.Attempts);
            }

            var containerId = ReadId(createBody);
            if (string.IsNullOrWhiteSpace(containerId))
            {
                return PublishResult.Failed((int)createResponse.StatusCode, "Threads did not return a container id.", createResult.Attempts - 1);
            }

            var publishResult = await retryExecutor.SendAsync(
                client,
                () => CreatePublishRequest(containerId),
                "Threads post publication",
                cancellationToken);
            using var publishResponse = publishResult.Response;
            var publishBody = await publishResponse.Content.ReadAsStringAsync(cancellationToken);
            if (!publishResponse.IsSuccessStatusCode)
            {
                return Failure(publishResponse, publishBody, publishResult.Attempts);
            }

            var remotePostId = ReadId(publishBody);
            if (string.IsNullOrWhiteSpace(remotePostId))
            {
                return PublishResult.Failed((int)publishResponse.StatusCode, "Threads did not return a post id.", publishResult.Attempts - 1);
            }

            logger.LogInformation("Threads publication succeeded. RemotePostId={RemotePostId}", remotePostId);
            return PublishResult.Succeeded(
                remotePostId,
                (int)publishResponse.StatusCode,
                (createResult.Attempts - 1) + (publishResult.Attempts - 1));
        }
        catch (ExternalApiException exception)
        {
            logger.LogError(exception, "Threads publication failed after retries.");
            return PublishResult.Failed(null, exception.Message, exception.Attempts - 1);
        }
    }

    private HttpRequestMessage CreateContainerRequest(string content)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, BuildRelativeUrl("me/threads"))
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["media_type"] = "TEXT",
                ["text"] = content
            })
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.AccessToken);
        return request;
    }

    private HttpRequestMessage CreatePublishRequest(string containerId)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, BuildRelativeUrl("me/threads_publish"))
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["creation_id"] = containerId
            })
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.AccessToken);
        return request;
    }

    private static string? ReadId(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.TryGetProperty("id", out var id) ? id.GetString() : null;
    }

    private static PublishResult Failure(HttpResponseMessage response, string body, int attempts) =>
        PublishResult.Failed((int)response.StatusCode, Limit(body), attempts - 1);

    private string BuildRelativeUrl(string resource) => string.IsNullOrWhiteSpace(_options.ApiVersion)
        ? resource
        : $"{_options.ApiVersion.Trim('/')}/{resource}";

    private static string Limit(string value) => value.Length <= 2000 ? value : value[..2000];
}
