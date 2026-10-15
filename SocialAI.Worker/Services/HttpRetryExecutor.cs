using Microsoft.Extensions.Options;
using SocialAI.Worker.Options;

namespace SocialAI.Worker.Services;

public sealed class HttpRetryExecutor(
    IOptions<ExternalApiOptions> options,
    TimeProvider timeProvider,
    ILogger<HttpRetryExecutor> logger)
{
    private readonly ExternalApiOptions _options = options.Value;

    public async Task<HttpSendResult> SendAsync(
        HttpClient client,
        Func<HttpRequestMessage> requestFactory,
        string operation,
        CancellationToken cancellationToken,
        bool retrySafe = true)
    {
        for (var attempt = 1; attempt <= _options.MaxAttempts; attempt++)
        {
            try
            {
                using var request = requestFactory();
                var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);

                if (!retrySafe || !RetryDecision.ShouldRetry(response.StatusCode) || attempt == _options.MaxAttempts)
                {
                    return new HttpSendResult(response, attempt);
                }

                logger.LogWarning(
                    "Transient HTTP failure for {Operation}. StatusCode={StatusCode}, Attempt={Attempt}/{MaxAttempts}",
                    operation,
                    (int)response.StatusCode,
                    attempt,
                    _options.MaxAttempts);
                response.Dispose();
            }
            catch (Exception exception) when (retrySafe && RetryDecision.ShouldRetry(exception, cancellationToken) && attempt < _options.MaxAttempts)
            {
                logger.LogWarning(
                    exception,
                    "Transient network failure for {Operation}. Attempt={Attempt}/{MaxAttempts}",
                    operation,
                    attempt,
                    _options.MaxAttempts);
            }
            catch (Exception exception) when (RetryDecision.ShouldRetry(exception, cancellationToken))
            {
                throw new ExternalApiException(operation, attempt, exception);
            }

            var delay = TimeSpan.FromSeconds(_options.BaseDelaySeconds * Math.Pow(2, attempt - 1));
            await Task.Delay(delay, timeProvider, cancellationToken);
        }

        throw new InvalidOperationException("Retry loop completed without a result.");
    }
}

public sealed record HttpSendResult(HttpResponseMessage Response, int Attempts);

public sealed class ExternalApiException(string operation, int attempts, Exception innerException)
    : Exception($"{operation} failed after {attempts} attempts.", innerException)
{
    public int Attempts { get; } = attempts;
}
