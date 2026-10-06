using System.ComponentModel.DataAnnotations;

namespace SocialAI.Cloud.Options;

public sealed class StorageOptions
{
    public const string SectionName = "Storage";

    public string Mode { get; init; } = "Memory";
    public string ConnectionString { get; init; } = string.Empty;
    public string AccountName { get; init; } = string.Empty;
    public string TableEndpoint { get; init; } = string.Empty;
    public string BlobEndpoint { get; init; } = string.Empty;
}

public sealed class SecurityOptions
{
    public const string SectionName = "Security";

    public bool RequireApiKey { get; init; } = true;
    public string AdminKey { get; init; } = string.Empty;
    public string CollectorKey { get; init; } = string.Empty;
}

public sealed class ContentAgentOptions
{
    public const string SectionName = "ContentAgent";

    [Required]
    public string TimeZone { get; init; } = "Asia/Seoul";

    [Range(1, 4)]
    public int MaxDailyPosts { get; init; } = 4;

    public string[] PostSlots { get; init; } = ["18:00", "19:00", "20:00", "21:00"];
    public string PublishMode { get; init; } = "DRY_RUN";
}

public sealed class OpenAiOptions
{
    public const string SectionName = "OpenAI";

    public string Endpoint { get; init; } = "https://api.openai.com/v1/chat/completions";
    public string ApiKey { get; init; } = string.Empty;
    public string Model { get; init; } = string.Empty;
}

public sealed class PushOptions
{
    public const string SectionName = "Push";

    public string Subject { get; init; } = string.Empty;
    public string PublicKey { get; init; } = string.Empty;
    public string PrivateKey { get; init; } = string.Empty;
}

public sealed class TelegramOptions
{
    public const string SectionName = "Telegram";

    public bool Enabled { get; init; }
    public string BotToken { get; init; } = string.Empty;
    public string ChatId { get; init; } = string.Empty;
    public string AllowedUserId { get; init; } = string.Empty;
}

public sealed class ThreadsCloudOptions
{
    public const string SectionName = "Threads";

    public bool Enabled { get; init; }
    public string BaseUrl { get; init; } = "https://graph.threads.net/";
    public string AccessToken { get; init; } = string.Empty;
}

public sealed class PrivacyOptions
{
    public const string SectionName = "Privacy";

    [Range(1, 100)]
    public int BlockThreshold { get; init; } = 40;

    public string[] BlockedTerms { get; init; } = [];
}
