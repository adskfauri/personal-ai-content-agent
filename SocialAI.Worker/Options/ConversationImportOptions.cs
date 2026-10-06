using System.ComponentModel.DataAnnotations;

namespace SocialAI.Worker.Options;

public sealed class ConversationImportOptions
{
    public const string SectionName = "ConversationImport";

    public bool Enabled { get; init; }

    [MaxLength(50)]
    public string[] ChatGptPaths { get; init; } = [];

    [MaxLength(50)]
    public string[] CodexPaths { get; init; } = [];
}
