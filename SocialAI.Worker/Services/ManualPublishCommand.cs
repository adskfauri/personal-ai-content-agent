using Microsoft.Extensions.Options;
using SocialAI.Worker.Options;
using SocialAI.Worker.Publishing;

namespace SocialAI.Worker.Services;

public static class ManualPublishCommand
{
    public static async Task<bool> TryRunAsync(
        IServiceProvider services,
        string[] args,
        CancellationToken cancellationToken = default)
    {
        var platform = GetValue(args, "--publish-platform");
        if (platform is null)
        {
            return false;
        }

        var text = GetValue(args, "--text");
        using var scope = services.CreateScope();
        var logger = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger("ManualPublish");

        if (string.IsNullOrWhiteSpace(text))
        {
            logger.LogError("Manual publication requires --text with a non-empty value.");
            Environment.ExitCode = 2;
            return true;
        }

        var publisher = scope.ServiceProvider.GetServices<ISocialPublisher>()
            .SingleOrDefault(x => string.Equals(x.Platform, platform, StringComparison.OrdinalIgnoreCase));
        if (publisher is null)
        {
            logger.LogError("Unknown platform {Platform}. Use Threads or X.", platform);
            Environment.ExitCode = 2;
            return true;
        }

        var maximumLength = string.Equals(platform, "Threads", StringComparison.OrdinalIgnoreCase)
            ? scope.ServiceProvider.GetRequiredService<IOptions<ThreadsOptions>>().Value.MaxContentLength
            : scope.ServiceProvider.GetRequiredService<IOptions<XOptions>>().Value.MaxContentLength;
        var validator = scope.ServiceProvider.GetRequiredService<ContentSafetyValidator>();
        var validation = validator.Validate(text, maximumLength);
        if (!validation.IsValid)
        {
            logger.LogError("Manual publication blocked by content validation. Errors={Errors}", string.Join(" | ", validation.Errors));
            Environment.ExitCode = 3;
            return true;
        }

        logger.LogWarning(
            "Manual publication is about to call the official {Platform} API. Content is not written to logs.",
            publisher.Platform);
        var result = await publisher.PublishAsync(text, cancellationToken);
        if (result.Success)
        {
            logger.LogInformation(
                "Manual publication succeeded. Platform={Platform}, RemotePostId={RemotePostId}, RetryCount={RetryCount}",
                publisher.Platform,
                result.RemotePostId,
                result.RetryCount);
            Environment.ExitCode = 0;
        }
        else
        {
            logger.LogError(
                "Manual publication failed. Platform={Platform}, HttpStatusCode={HttpStatusCode}, RetryCount={RetryCount}, Error={Error}",
                publisher.Platform,
                result.HttpStatusCode,
                result.RetryCount,
                result.ErrorMessage);
            Environment.ExitCode = 1;
        }

        return true;
    }

    private static string? GetValue(string[] args, string name)
    {
        for (var index = 0; index < args.Length - 1; index++)
        {
            if (string.Equals(args[index], name, StringComparison.OrdinalIgnoreCase))
            {
                return args[index + 1];
            }
        }

        return null;
    }
}
