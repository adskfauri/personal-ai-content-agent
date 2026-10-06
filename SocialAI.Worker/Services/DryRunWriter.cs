using System.Globalization;
using System.Text;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Data.Entities;
using SocialAI.Worker.Options;

namespace SocialAI.Worker.Services;

public sealed class DryRunWriter(
    IOptions<SocialPostingOptions> options,
    IHostEnvironment environment)
{
    public async Task<string> WriteAsync(
        ContentItem content,
        string platform,
        CancellationToken cancellationToken)
    {
        var scheduled = content.ScheduledAt ?? DateTimeOffset.Now;
        var directory = Path.Combine(
            environment.ContentRootPath,
            options.Value.DryRunOutputDirectory,
            scheduled.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        Directory.CreateDirectory(directory);

        var path = Path.Combine(
            directory,
            string.Format(CultureInfo.InvariantCulture, "{0:HHmm}-{1:00}.md", scheduled, content.Sequence));
        var builder = new StringBuilder()
            .AppendLine("# DryRun 게시 예정 콘텐츠")
            .AppendLine()
            .AppendLine(CultureInfo.InvariantCulture, $"- Platform: {platform}")
            .AppendLine(CultureInfo.InvariantCulture, $"- Topic: {content.Topic}")
            .AppendLine(CultureInfo.InvariantCulture, $"- Category: {content.Category}")
            .AppendLine(CultureInfo.InvariantCulture, $"- ContentType: {content.ContentType}")
            .AppendLine(CultureInfo.InvariantCulture, $"- ScheduledAt: {scheduled:O}")
            .AppendLine(CultureInfo.InvariantCulture, $"- Sequence: {content.Sequence}")
            .AppendLine(CultureInfo.InvariantCulture, $"- Score: {content.Score}")
            .AppendLine(CultureInfo.InvariantCulture, $"- TechnicalValue: {content.TechnicalValue}")
            .AppendLine(CultureInfo.InvariantCulture, $"- ShareValue: {content.ShareValue}")
            .AppendLine(CultureInfo.InvariantCulture, $"- MarketingValue: {content.MarketingValue}")
            .AppendLine(CultureInfo.InvariantCulture, $"- PrivacyRisk: {content.PrivacyRisk}")
            .AppendLine(CultureInfo.InvariantCulture, $"- SourceActivityIds: {content.SourceActivityIds}")
            .AppendLine()
            .AppendLine("## Problem")
            .AppendLine(content.Problem)
            .AppendLine()
            .AppendLine("## Learning")
            .AppendLine(content.Learning)
            .AppendLine()
            .AppendLine("## Decision")
            .AppendLine(content.Decision)
            .AppendLine()
            .AppendLine("## Threads")
            .AppendLine(content.ThreadsText)
            .AppendLine()
            .AppendLine("## X")
            .AppendLine(content.XText);

        await File.WriteAllTextAsync(path, builder.ToString(), Encoding.UTF8, cancellationToken);
        return path;
    }
}
