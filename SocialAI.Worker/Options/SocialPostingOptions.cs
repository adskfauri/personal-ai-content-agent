using System.ComponentModel.DataAnnotations;

namespace SocialAI.Worker.Options;

public sealed class SocialPostingOptions
{
    public const string SectionName = "SocialPosting";

    public bool Enabled { get; init; }
    public bool ThreadsEnabled { get; init; }
    public bool XEnabled { get; init; }
    public bool DryRun { get; init; } = true;
    public string DryRunOutputDirectory { get; init; } = "output";

    [Required]
    public string ActivityCollectTime { get; init; } = "08:00";

    [Required]
    public string CurationTime { get; init; } = "17:30";

    // Kept for backward-compatible configuration. New scheduling uses the list.
    public string ContentGenerateTime { get; init; } = "17:30";
    public string ThreadsPostTime { get; init; } = "18:00";
    public string[] ThreadsPostTimes { get; init; } = ["18:00", "19:00", "20:00", "21:00"];
    public string[] XPostTimes { get; init; } = ["18:00"];

    [Required]
    public string XPostTime { get; init; } = "18:00";

    [Required]
    public string Timezone { get; init; } = "Asia/Seoul";

    [Range(5, 3600)]
    public int PollingSeconds { get; init; } = 30;
}
