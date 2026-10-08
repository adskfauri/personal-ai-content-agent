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

        var publishing = false;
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

            publishing = true;
            var publishResult = await retryExecutor.SendAsync(
                client,
                () => CreatePublishRequest(containerId),
                "Threads post publication",
                cancellationToken, retrySafe: false);
            using var publishResponse = publishResult.Response;
            var publishBody = await publishResponse.Content.ReadAsStringAsync(cancellationToken);
            if (!publishResponse.IsSuccessStatusCode)
            {
                return Failure(publishResponse, publishBody, publishResult.Attempts) with
                { Uncertain = (int)publishResponse.StatusCode >= 500 || (int)publishResponse.StatusCode == 408 };
            }

            var remotePostId = ReadId(publishBody);
            if (string.IsNullOrWhiteSpace(remotePostId))
            {
                return PublishResult.Failed((int)publishResponse.StatusCode, "Threads did not return a post id.", publishResult.Attempts - 1) with { Uncertain = true };
            }

            logger.LogInformation("Threads publication succeeded. RemotePostId={RemotePostId}", remotePostId);
            return PublishResult.Succeeded(
                remotePostId,
                (int)publishResponse.StatusCode,
                (createResult.Attempts - 1) + (publishResult.Attempts - 1));
        }
        catch (ExternalApiException exception)
        {
            logger.LogError("Threads publication request failed. Uncertain={Uncertain}", publishing);
            return PublishResult.Failed(null, "Threads request failed; review remote result before retrying.", exception.Attempts - 1) with { Uncertain = publishing };
        }
        catch (JsonException)
        { return PublishResult.Failed(null, "Invalid Threads response.", 0) with { Uncertain = publishing }; }
        catch (OperationCanceledException) when (publishing)
        { return PublishResult.Failed(null, "Threads publication interrupted; verify remote result.", 0) with { Uncertain = true }; }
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
        PublishResult.Failed((int)response.StatusCode, $"Threads HTTP {(int)response.StatusCode}", attempts - 1);

    private string BuildRelativeUrl(string resource) => string.IsNullOrWhiteSpace(_options.ApiVersion)
        ? resource
        : $"{_options.ApiVersion.Trim('/')}/{resource}";

}
