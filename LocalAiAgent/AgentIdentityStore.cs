using System.Text;
using System.Text.RegularExpressions;
using System.Runtime.CompilerServices;

[assembly: InternalsVisibleTo("SocialAI.LocalAiAgent.Tests")]

namespace SocialAI.LocalAiAgent;

internal static class AgentIdentityStore
{
    private const string IdentityFileName = "agent-id";
    private static readonly Regex AgentIdPattern = new("^[\\w.-]{8,80}$", RegexOptions.CultureInvariant);

    public static string GetOrCreate(string? storageDirectory = null, string? configuredAgentId = null)
    {
        var configured = configuredAgentId ?? Environment.GetEnvironmentVariable("SOCIALAI_LOCAL_AI_AGENT_ID");
        if (!string.IsNullOrWhiteSpace(configured))
        {
            if (!AgentIdPattern.IsMatch(configured))
                throw new InvalidOperationException("SOCIALAI_LOCAL_AI_AGENT_ID must be 8-80 letters, digits, dots, underscores, or hyphens.");
            return configured;
        }

        var directory = storageDirectory;
        if (string.IsNullOrWhiteSpace(directory))
        {
            var localData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (string.IsNullOrWhiteSpace(localData))
                throw new InvalidOperationException("No per-user application data directory is available to persist the Agent identity.");
            directory = Path.Combine(localData, "SocialAI", "LocalAiAgent");
        }

        Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, IdentityFileName);
        for (var attempt = 0; attempt < 20; attempt++)
        {
            try
            {
                using var stream = new FileStream(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
                if (stream.Length > 0)
                {
                    using var reader = new StreamReader(stream, Encoding.UTF8, detectEncodingFromByteOrderMarks: true, 1024, leaveOpen: true);
                    var existing = reader.ReadToEnd().Trim();
                    if (!AgentIdPattern.IsMatch(existing))
                        throw new InvalidOperationException("The persisted SocialAI Agent identity is invalid; set SOCIALAI_LOCAL_AI_AGENT_ID to replace it deliberately.");
                    return existing;
                }

                var created = Guid.NewGuid().ToString("N");
                stream.Write(Encoding.UTF8.GetBytes(created));
                stream.Flush(flushToDisk: true);
                return created;
            }
            catch (IOException) when (attempt < 19)
            {
                Thread.Sleep(50);
            }
        }

        throw new IOException("Could not persist the SocialAI Agent identity.");
    }
}
