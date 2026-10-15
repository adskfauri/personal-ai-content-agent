namespace SocialAI.LocalAiAgent;

public sealed record AgentSettings
{
    public AgentSettings(Uri apiBaseUri, Uri ollamaBaseUri, string agentKey, bool enabled,
        int pollIntervalSeconds, int requestTimeoutSeconds)
    {
        if (apiBaseUri.Scheme != Uri.UriSchemeHttps || !string.IsNullOrEmpty(apiBaseUri.UserInfo)
            || !string.IsNullOrEmpty(apiBaseUri.Query) || !string.IsNullOrEmpty(apiBaseUri.Fragment))
            throw new InvalidOperationException("SocialAI Worker URL must use HTTPS and must not contain credentials, a query, or a fragment.");
        if (ollamaBaseUri.Scheme != Uri.UriSchemeHttp || !ollamaBaseUri.IsLoopback || ollamaBaseUri.Port != 11434 || !string.IsNullOrEmpty(ollamaBaseUri.UserInfo))
            throw new InvalidOperationException("Ollama must use HTTP loopback on port 11434; remote endpoints are forbidden.");
        if (pollIntervalSeconds is < 30 or > 60) throw new ArgumentOutOfRangeException(nameof(pollIntervalSeconds));
        if (requestTimeoutSeconds is < 30 or > 900) throw new ArgumentOutOfRangeException(nameof(requestTimeoutSeconds));
        ApiBaseUri = apiBaseUri; OllamaBaseUri = ollamaBaseUri; AgentKey = agentKey;
        Enabled = enabled; PollIntervalSeconds = pollIntervalSeconds; RequestTimeoutSeconds = requestTimeoutSeconds;
    }

    public Uri ApiBaseUri { get; }
    public Uri OllamaBaseUri { get; }
    public string AgentKey { get; }
    public bool Enabled { get; }
    public int PollIntervalSeconds { get; }
    public int RequestTimeoutSeconds { get; }

    public static AgentSettings LoadFromEnvironment()
    {
        var apiText = Environment.GetEnvironmentVariable("SOCIALAI_API_URL") ?? string.Empty;
        if (!Uri.TryCreate(apiText, UriKind.Absolute, out var apiUri) || apiUri.Scheme != Uri.UriSchemeHttps ||
            !string.IsNullOrEmpty(apiUri.UserInfo) || !string.IsNullOrEmpty(apiUri.Fragment))
        {
            throw new InvalidOperationException("SOCIALAI_API_URL must be an HTTPS Worker URL without credentials or a fragment.");
        }

        var ollamaText = Environment.GetEnvironmentVariable("SOCIALAI_OLLAMA_URL") ?? "http://127.0.0.1:11434";
        if (!Uri.TryCreate(ollamaText, UriKind.Absolute, out var ollamaUri) || ollamaUri.Scheme != Uri.UriSchemeHttp ||
            !ollamaUri.IsLoopback || ollamaUri.Port != 11434 || !string.IsNullOrEmpty(ollamaUri.UserInfo))
        {
            throw new InvalidOperationException("SOCIALAI_OLLAMA_URL must use HTTP loopback on port 11434; remote Ollama URLs are forbidden.");
        }

        var key = Environment.GetEnvironmentVariable("SOCIALAI_LOCAL_AI_AGENT_KEY");
        if (string.IsNullOrWhiteSpace(key) && OperatingSystem.IsWindows())
        {
            key = WindowsCredentialStore.Read();
        }

        var poll = ParseBoundedInt("SOCIALAI_LOCAL_AI_POLL_SECONDS", 30, 30, 60);
        var timeout = ParseBoundedInt("SOCIALAI_LOCAL_AI_TIMEOUT_SECONDS", 600, 30, 900);
        return new AgentSettings(apiUri, ollamaUri, key ?? string.Empty,
            string.Equals(Environment.GetEnvironmentVariable("SOCIALAI_LOCAL_AI_ENABLED"), "true", StringComparison.OrdinalIgnoreCase),
            poll, timeout);
    }

    private static int ParseBoundedInt(string key, int fallback, int minimum, int maximum)
    {
        return int.TryParse(Environment.GetEnvironmentVariable(key), out var value) && value >= minimum && value <= maximum
            ? value
            : fallback;
    }
}
