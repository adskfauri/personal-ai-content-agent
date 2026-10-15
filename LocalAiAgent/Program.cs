using SocialAI.LocalAiAgent;

if (args.Length == 1 && args[0] == "--save-key")
{
    WindowsCredentialStore.SaveKeyFromConsole();
    return 0;
}

if (!string.Equals(Environment.GetEnvironmentVariable("SOCIALAI_LOCAL_AI_ENABLED"), "true", StringComparison.OrdinalIgnoreCase))
{
    Console.WriteLine("Local AI Agent is disabled. Set SOCIALAI_LOCAL_AI_ENABLED=true only after the organization approves its use.");
    return 0;
}

AgentSettings settings;
try { settings = AgentSettings.LoadFromEnvironment(); }
catch (InvalidOperationException error)
{
    Console.Error.WriteLine(error.Message);
    return 2;
}

if (string.IsNullOrWhiteSpace(settings.AgentKey))
{
    Console.Error.WriteLine("No Local AI Agent key is available. Configure Windows Credential Manager or SOCIALAI_LOCAL_AI_AGENT_KEY.");
    return 2;
}

using var cancellation = new CancellationTokenSource();
Console.CancelKeyPress += (_, eventArgs) => { eventArgs.Cancel = true; cancellation.Cancel(); };
using var workerHttp = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(90) };
using var ollamaHttp = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
{ Timeout = TimeSpan.FromSeconds(settings.RequestTimeoutSeconds + 30) };
var ollama = new OllamaClient(ollamaHttp, settings.OllamaBaseUri);
var runner = new LocalAiAgentRunner(settings, workerHttp, ollama);
Console.WriteLine("Local AI Agent started. It only polls the configured HTTPS Worker and calls Ollama on loopback. Press Ctrl+C to stop.");
await runner.RunAsync(cancellation.Token);
return 0;
