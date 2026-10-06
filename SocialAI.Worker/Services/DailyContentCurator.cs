using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using SocialAI.Worker.AI;
using SocialAI.Worker.AI.Models;
using SocialAI.Worker.Data.Entities;
using SocialAI.Worker.Options;

namespace SocialAI.Worker.Services;

public sealed partial class DailyContentCurator(
    IContentAnalyzer analyzer,
    BusinessPrivacyFilter privacyFilter,
    ContentSafetyValidator safetyValidator,
    IOptions<AiOptions> aiOptions,
    IOptions<ContentSafetyOptions> safetyOptions,
    IOptions<ThreadsOptions> threadsOptions,
    IOptions<SocialPostingOptions> postingOptions,
    TimeProvider timeProvider,
    ILogger<DailyContentCurator> logger)
{
    public async Task<IReadOnlyCollection<CuratedContent>> CurateAsync(
        IReadOnlyCollection<ActivityItem> activities,
        IReadOnlyCollection<ContentItem> previousContents,
        CancellationToken cancellationToken)
    {
        var technicalActivities = activities
            .Where(ActivityTopicClassifier.IsTechnical)
            .ToArray();
        var groups = technicalActivities
            .GroupBy(ActivityTopicClassifier.Classify)
            .OrderByDescending(group => group.Any(x =>
                x.Source.Equals("ChatGPT", StringComparison.OrdinalIgnoreCase) ||
                x.Source.Equals("Codex", StringComparison.OrdinalIgnoreCase)))
            .ThenByDescending(group => group.Count())
            .ThenBy(group => group.Key)
            .Take(8)
            .ToArray();

        var candidates = new List<CuratedContent>();
        foreach (var group in groups)
        {
            cancellationToken.ThrowIfCancellationRequested();
            ContentAnalysisResult analysis;
            try
            {
                analysis = await analyzer.AnalyzeAsync(group.ToArray(), cancellationToken);
            }
            catch (Exception exception) when (postingOptions.Value.DryRun &&
                                               exception is InvalidOperationException or HttpRequestException)
            {
                logger.LogWarning(exception, "AI analysis unavailable during DryRun; using evidence-only fallback.");
                analysis = BuildFallback(group);
            }

            var textToAssess = string.Join(
                "\n",
                analysis.Topic,
                analysis.Summary,
                analysis.Problem,
                analysis.Learning,
                analysis.Decision,
                analysis.ThreadsContent);
            var privacy = privacyFilter.Assess(textToAssess);
            var privacyRisk = Math.Max(analysis.PrivacyRisk, privacy.Risk);
            var technicalValue = analysis.TechnicalValue > 0 ? analysis.TechnicalValue : analysis.Score;
            var shareValue = analysis.ShareValue > 0 ? analysis.ShareValue : analysis.Score;
            var score = CalculateScore(analysis, technicalValue, shareValue, privacyRisk);
            var threadsText = BusinessPrivacyFilter.Sanitize(analysis.ThreadsContent.Trim());
            var validation = safetyValidator.Validate(threadsText, threadsOptions.Value.MaxContentLength);

            if (privacyRisk >= safetyOptions.Value.PrivacyRiskThreshold ||
                technicalValue < safetyOptions.Value.MinimumTechnicalValue ||
                shareValue < safetyOptions.Value.MinimumShareValue ||
                !validation.IsValid ||
                score < aiOptions.Value.MinimumScore)
            {
                logger.LogInformation(
                    "Curation candidate excluded. Category={Category}, Score={Score}, PrivacyRisk={PrivacyRisk}",
                    group.Key,
                    score,
                    privacyRisk);
                continue;
            }

            var candidate = new CuratedContent(
                analysis.Topic.Trim(),
                analysis.Summary.Trim(),
                threadsText,
                BusinessPrivacyFilter.Sanitize(analysis.XContent.Trim()),
                string.IsNullOrWhiteSpace(analysis.Category) ? group.Key : analysis.Category.Trim(),
                string.IsNullOrWhiteSpace(analysis.ContentType) ? group.Key : analysis.ContentType.Trim(),
                BusinessPrivacyFilter.Sanitize(analysis.Problem.Trim()),
                BusinessPrivacyFilter.Sanitize(analysis.Learning.Trim()),
                BusinessPrivacyFilter.Sanitize(analysis.Decision.Trim()),
                score,
                technicalValue,
                shareValue,
                analysis.MarketingValue,
                analysis.Novelty,
                privacyRisk,
                group.Select(x => x.Id).ToArray(),
                group.Select(x => x.SourceUrl ?? $"{x.Source}:{x.SourceId}").ToArray());

            if (!IsDuplicate(candidate, candidates) && !IsDuplicate(candidate, previousContents))
            {
                candidates.Add(candidate);
            }
        }

        var scheduled = Schedule(candidates.OrderByDescending(x => x.Score).ToArray());
        logger.LogInformation(
            "Daily curation compared activities. Total={Total}, Technical={Technical}, CandidateTopics={CandidateTopics}, FinalTopics={FinalTopics}",
            activities.Count,
            technicalActivities.Length,
            candidates.Count,
            scheduled.Length);
        return scheduled;
    }

    private CuratedContent[] Schedule(IReadOnlyCollection<CuratedContent> candidates)
    {
        var times = postingOptions.Value.ThreadsPostTimes;
        if (times.Length == 0)
        {
            return [];
        }

        var zone = TimeZoneInfo.FindSystemTimeZoneById(postingOptions.Value.Timezone);
        var localDate = TimeZoneInfo.ConvertTime(timeProvider.GetUtcNow(), zone).Date;
        return candidates
            .Take(Math.Min(4, times.Length))
            .Select((candidate, index) =>
            {
                if (!TimeOnly.TryParse(times[index], out var time))
                {
                    return candidate with { Sequence = index + 1 };
                }

                var localDateTime = localDate.Add(time.ToTimeSpan());
                var scheduledAt = new DateTimeOffset(localDateTime, zone.GetUtcOffset(localDateTime));
                return candidate with { Sequence = index + 1, ScheduledAt = scheduledAt };
            })
            .ToArray();
    }

    private static int CalculateScore(ContentAnalysisResult analysis, int technicalValue, int shareValue, int privacyRisk) =>
        Math.Clamp(
            (int)Math.Round(
                technicalValue * 0.35 +
                shareValue * 0.25 +
                analysis.Novelty * 0.15 +
                analysis.MarketingValue * 0.10 +
                analysis.Score * 0.15 -
                privacyRisk * 0.50),
            0,
            100);

    private static bool IsDuplicate(CuratedContent candidate, IEnumerable<CuratedContent> previous) =>
        previous.Any(existing => Similarity(candidate.Topic, existing.Topic) >= 0.65 ||
                                 Similarity(candidate.Summary, existing.Summary) >= 0.70);

    private static bool IsDuplicate(CuratedContent candidate, IEnumerable<ContentItem> previous) =>
        previous.Any(existing => Similarity(candidate.Topic, existing.Topic) >= 0.65 ||
                                 Similarity(candidate.Summary, existing.Summary) >= 0.70);

    private static double Similarity(string left, string right)
    {
        var a = Tokens(left);
        var b = Tokens(right);
        if (a.Count == 0 || b.Count == 0)
        {
            return 0;
        }

        return a.Intersect(b, StringComparer.OrdinalIgnoreCase).Count() /
               (double)a.Union(b, StringComparer.OrdinalIgnoreCase).Count();
    }

    private static HashSet<string> Tokens(string value) =>
        TokenRegex().Matches(value ?? string.Empty)
            .Select(x => x.Value.ToLowerInvariant())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

    private static ContentAnalysisResult BuildFallback(IEnumerable<ActivityItem> activities)
    {
        var first = activities.First();
        var category = ActivityTopicClassifier.Classify(first);
        var evidence = $"{first.Title}: {first.Content}".Trim();
        var summary = evidence.Length <= 500 ? evidence : evidence[..500];
        return new ContentAnalysisResult
        {
            Topic = first.Title,
            Summary = summary,
            ThreadsContent = $"{Hook(category)}\n\n{summary}",
            XContent = summary,
            Category = category,
            ContentType = category,
            Problem = first.Title,
            Learning = summary,
            Decision = "원본 활동에서 확인된 내용만 정리했습니다.",
            Score = 65,
            TechnicalValue = 65,
            ShareValue = 55,
            MarketingValue = 35,
            Novelty = 55,
            PrivacyRisk = 0,
            SourceReferences = activities.Select(x => x.SourceId).ToList()
        };
    }

    private static string Hook(string category) => category switch
    {
        "ProblemSolving" => "오류 하나를 따라가다 보니 원인이 다른 곳에 있었다.",
        "AIUsage" => "AI 자동화를 만들면서 가장 먼저 정리해야 할 것을 배웠다.",
        "Architecture" => "기능보다 구조를 먼저 이해해야 하는 순간이 있다.",
        "DevTip" => "코드보다 변경의 맥락이 더 중요할 때가 있다.",
        _ => "오늘 작업에서 하나를 제대로 이해했다."
    };

    [GeneratedRegex(@"[\p{L}\p{Nd}]{2,}", RegexOptions.IgnoreCase)]
    private static partial Regex TokenRegex();
}

public sealed record CuratedContent(
    string Topic,
    string Summary,
    string ThreadsText,
    string XText,
    string Category,
    string ContentType,
    string Problem,
    string Learning,
    string Decision,
    int Score,
    int TechnicalValue,
    int ShareValue,
    int MarketingValue,
    int Novelty,
    int PrivacyRisk,
    IReadOnlyCollection<long> SourceActivityIds,
    IReadOnlyCollection<string> SourceReferences,
    int Sequence = 0,
    DateTimeOffset? ScheduledAt = null);
