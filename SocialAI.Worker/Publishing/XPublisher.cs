using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Options;
using SocialAI.Worker.Publishing.Models;
using SocialAI.Worker.Services;

namespace SocialAI.Worker.Publishing;

public sealed class XPublisher(
    IHttpClientFactory httpClientFactory,
    IOptions<XOptions> options,
    HttpRetryExecutor retryExecutor,
    ILogger<XPublisher> logger) : ISocialPublisher
{
    private readonly XOptions _options = options.Value;

    public string Platform => "X";

    public async Task<PublishResult> PublishAsync(string content, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(_options.AccessToken))
        {
            return PublishResult.Failed(null, "X:AccessToken is not configured.", 0);
        }

        try
        {
            var client = httpClientFactory.CreateClient(HttpClientNames.X);
            var sendResult = await retryExecutor.SendAsync(
                client,
                () => CreateRequest(content),
                "X post publication",
                cancellationToken);
            using var response = sendResult.Response;
            var body = await response.Content.ReadAsStringAsync(cancellationToken);

            if (!response.IsSuccessStatusCode)
            {
                return PublishResult.Failed((int)response.StatusCode, Limit(body), sendResult.Attempts - 1);
            }

            var remotePostId = ReadId(body);
            if (string.IsNullOrWhiteSpace(remotePostId))
            {
                return PublishResult.Failed((int)response.StatusCode, "X did not return a post id.", sendResult.Attempts - 1);
            }

            logger.LogInformation("X publication succeeded. RemotePostId={RemotePostId}", remotePostId);
            return PublishResult.Succeeded(remotePostId, (int)response.StatusCode, sendResult.Attempts - 1);
        }
        catch (ExternalApiException exception)
        {
            logger.LogError(exception, "X publication failed after retries.");
            return PublishResult.Failed(null, exception.Message, exception.Attempts - 1);
        }
    }

    private HttpRequestMessage CreateRequest(string content)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "2/tweets")
        {
            Content = JsonContent.Create(new { text = content })
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.AccessToken);
        return request;
    }

    private static string? ReadId(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.TryGetProperty("data", out var data) && data.TryGetProperty("id", out var id)
            ? id.GetString()
            : null;
    }

    private static string Limit(string value) => value.Length <= 2000 ? value : value[..2000];
}
