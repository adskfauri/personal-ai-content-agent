using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using SocialAI.Cloud.Contracts;
using SocialAI.Cloud.Domain;
using SocialAI.Cloud.Options;
using SocialAI.Cloud.Services;
using SocialAI.Cloud.Storage;

var builder = WebApplication.CreateBuilder(args);
builder.Services.ConfigureHttpJsonOptions(options =>
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter()));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddOptions<StorageOptions>().BindConfiguration(StorageOptions.SectionName).ValidateOnStart();
builder.Services.AddOptions<SecurityOptions>().BindConfiguration(SecurityOptions.SectionName).ValidateOnStart();
builder.Services.AddOptions<ContentAgentOptions>()
    .BindConfiguration(ContentAgentOptions.SectionName)
    .ValidateDataAnnotations()
    .ValidateOnStart();
builder.Services.AddOptions<OpenAiOptions>().BindConfiguration(OpenAiOptions.SectionName).ValidateOnStart();
builder.Services.AddOptions<PushOptions>().BindConfiguration(PushOptions.SectionName).ValidateOnStart();
builder.Services.AddOptions<TelegramOptions>().BindConfiguration(TelegramOptions.SectionName).ValidateOnStart();
builder.Services.AddOptions<ThreadsCloudOptions>().BindConfiguration(ThreadsCloudOptions.SectionName).ValidateOnStart();

var storageMode = builder.Configuration[$"{StorageOptions.SectionName}:Mode"] ?? "Memory";
if (storageMode.Equals("Azure", StringComparison.OrdinalIgnoreCase))
{
    builder.Services.AddSingleton<ICloudStore, AzureTableCloudStore>();
}
else
{
    builder.Services.AddSingleton<ICloudStore, InMemoryCloudStore>();
}

builder.Services.AddHttpClient("OpenAI", client => client.Timeout = TimeSpan.FromSeconds(45));
builder.Services.AddHttpClient("Telegram", client => client.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddHttpClient("Threads", client => client.Timeout = TimeSpan.FromSeconds(30));
builder.Services.AddSingleton<ActivitySanitizer>();
builder.Services.AddSingleton<IContentComposer, ContentComposer>();
builder.Services.AddSingleton<NotificationService>();
builder.Services.AddSingleton<CurationJobService>();
builder.Services.AddSingleton<PublishJobService>();
builder.Services.AddHealthChecks();

var app = builder.Build();
var security = app.Services.GetRequiredService<IOptions<SecurityOptions>>().Value;
if (app.Environment.IsProduction() && security.RequireApiKey &&
    (string.IsNullOrWhiteSpace(security.AdminKey) || string.IsNullOrWhiteSpace(security.CollectorKey)))
{
    throw new InvalidOperationException("Production requires Security:AdminKey and Security:CollectorKey.");
}

using (var initializationScope = app.Services.CreateScope())
{
    await initializationScope.ServiceProvider.GetRequiredService<ICloudStore>()
        .InitializeAsync(CancellationToken.None);
}

var jobName = GetJobName(args);
if (jobName is not null)
{
    using var jobScope = app.Services.CreateScope();
    var count = jobName switch
    {
        "curate" => await jobScope.ServiceProvider.GetRequiredService<CurationJobService>()
            .RunAsync(CancellationToken.None),
        "publish" => await jobScope.ServiceProvider.GetRequiredService<PublishJobService>()
            .RunAsync(CancellationToken.None),
        _ => throw new InvalidOperationException($"Unknown job '{jobName}'.")
    };
    app.Logger.LogInformation("Cloud job completed. Job={Job}, Count={Count}", jobName, count);
    return;
}

app.UseDefaultFiles();
app.UseStaticFiles();
app.Use(async (context, next) =>
{
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["X-Frame-Options"] = "DENY";
    context.Response.Headers["Referrer-Policy"] = "no-referrer";
    context.Response.Headers["Content-Security-Policy"] =
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
    await next(context);
});
app.Use(async (context, next) =>
{
    if (!context.Request.Path.StartsWithSegments("/api") ||
        context.Request.Path.StartsWithSegments("/api/config") ||
        !security.RequireApiKey)
    {
        await next(context);
        return;
    }

    var supplied = context.Request.Headers["X-SocialAI-Key"].ToString();
    var expected = context.Request.Path.StartsWithSegments("/api/activities")
        ? new[] { security.CollectorKey, security.AdminKey }
        : new[] { security.AdminKey };
    if (string.IsNullOrWhiteSpace(supplied) ||
        !expected.Where(x => !string.IsNullOrWhiteSpace(x)).Any(x => FixedTimeEquals(x, supplied)))
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        await context.Response.WriteAsJsonAsync(new { error = "unauthorized" });
        return;
    }

    await next(context);
});

app.MapHealthChecks("/health");
app.MapGet("/api/config", (IOptions<PushOptions> push) => Results.Ok(new
{
    pushPublicKey = push.Value.PublicKey,
    publishMode = app.Services.GetRequiredService<IOptions<ContentAgentOptions>>().Value.PublishMode
}));

app.MapPost("/api/activities", async (
    ActivityUploadRequest request,
    ICloudStore store,
    ActivitySanitizer sanitizer,
    TimeProvider timeProvider,
    CancellationToken cancellationToken) =>
{
    var sanitizedTitle = sanitizer.Sanitize(request.Title);
    var sanitizedContent = sanitizer.Sanitize(request.Content);
    var risk = (RiskLevel)Math.Max((int)sanitizedTitle.Risk, (int)sanitizedContent.Risk);
    if (risk is RiskLevel.Sensitive or RiskLevel.Blocked)
    {
        return Results.UnprocessableEntity(new
        {
            error = "sensitive_activity",
            reasons = sanitizedTitle.Reasons.Concat(sanitizedContent.Reasons).Distinct()
        });
    }

    var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sanitizedContent.SanitizedContent)))
        .ToLowerInvariant();
    var id = string.IsNullOrWhiteSpace(request.Id) ? hash : request.Id;
    var activity = new ActivityRecord(
        id,
        request.SourceType,
        request.SourceId,
        request.CreatedAtUtc,
        sanitizedTitle.SanitizedContent,
        sanitizedContent.SanitizedContent,
        request.Category,
        hash,
        timeProvider.GetUtcNow(),
        CorrelationId: request.CorrelationId ?? Guid.NewGuid().ToString("N"));
    return await store.AddActivityAsync(activity, cancellationToken)
        ? Results.Created($"/api/activities/{id}", new { id })
        : Results.Ok(new { id, duplicate = true });
});

app.MapGet("/api/candidates", async (
    string? status,
    ICloudStore store,
    CancellationToken cancellationToken) =>
{
    CandidateStatus? parsed = null;
    if (!string.IsNullOrWhiteSpace(status) && Enum.TryParse<CandidateStatus>(status, true, out var value))
    {
        parsed = value;
    }

    return Results.Ok(await store.GetCandidatesAsync(parsed, cancellationToken));
});

app.MapGet("/api/summary", async (ICloudStore store, CancellationToken cancellationToken) =>
{
    var all = await store.GetCandidatesAsync(null, cancellationToken);
    return Results.Ok(new
    {
        pending = all.Count(x => x.Status == CandidateStatus.Pending),
        approved = all.Count(x => x.Status == CandidateStatus.Approved),
        published = all.Count(x => x.Status == CandidateStatus.Published),
        failed = all.Count(x => x.Status == CandidateStatus.Failed)
    });
});

app.MapPost("/api/candidates/{id}/approve", async (
    string id,
    ICloudStore store,
    TimeProvider timeProvider,
    CancellationToken cancellationToken) =>
    await TransitionAsync(id, CandidateStatus.Approved, "PWA", store, timeProvider, cancellationToken));

app.MapPost("/api/candidates/{id}/reject", async (
    string id,
    ICloudStore store,
    TimeProvider timeProvider,
    CancellationToken cancellationToken) =>
    await TransitionAsync(id, CandidateStatus.Rejected, "PWA", store, timeProvider, cancellationToken));

app.MapPut("/api/candidates/{id}", async (
    string id,
    CandidateEditRequest request,
    ICloudStore store,
    ActivitySanitizer sanitizer,
    TimeProvider timeProvider,
    CancellationToken cancellationToken) =>
{
    var existing = await store.GetCandidateAsync(id, cancellationToken);
    if (existing is null)
    {
        return Results.NotFound();
    }

    if (existing.Status is CandidateStatus.Published or CandidateStatus.Rejected)
    {
        return Results.Conflict(new { error = "final_candidate_cannot_be_edited" });
    }

    var sanitized = sanitizer.Sanitize(request.Content);
    if (sanitized.Risk is RiskLevel.Sensitive or RiskLevel.Blocked)
    {
        return Results.UnprocessableEntity(new { error = "sensitive_content", reasons = sanitized.Reasons });
    }

    var updated = existing with
    {
        Content = sanitized.SanitizedContent.Trim(),
        Risk = sanitized.Risk,
        PrivacyScore = sanitized.PrivacyScore,
        Status = request.Approve ? CandidateStatus.Approved : CandidateStatus.Pending,
        UpdatedAtUtc = timeProvider.GetUtcNow()
    };
    await store.UpsertCandidateAsync(updated, cancellationToken);
    return Results.Ok(updated);
});

app.MapPost("/api/candidates/merge-preview", async (
    CandidateMergeRequest request,
    ICloudStore store,
    IContentComposer composer,
    TimeProvider timeProvider,
    CancellationToken cancellationToken) =>
{
    if (request.CandidateIds.Count is < 2 or > 4)
    {
        return Results.BadRequest(new { error = "select_between_2_and_4_candidates" });
    }

    var sources = await LoadCandidatesAsync(request.CandidateIds, store, cancellationToken);
    if (sources.Count != request.CandidateIds.Count)
    {
        return Results.NotFound(new { error = "candidate_not_found" });
    }

    var content = await composer.ComposeAsync(
        sources.Select(x => x.Content).ToArray(),
        "MERGE",
        request.Style,
        cancellationToken);
    var now = timeProvider.GetUtcNow();
    return Results.Ok(new ContentCandidate(
        Guid.NewGuid().ToString("N"),
        string.Join(" + ", sources.Select(x => x.Topic).Distinct(StringComparer.OrdinalIgnoreCase)),
        content,
        sources.Min(x => x.ScheduledAtUtc),
        CandidateStatus.Draft,
        sources.Max(x => x.Risk),
        sources.Max(x => x.ContentScore),
        sources.Max(x => x.PrivacyScore),
        sources.SelectMany(x => x.SourceActivityIds).Distinct(StringComparer.Ordinal).ToArray(),
        GenerationType.Merged,
        sources.Select(x => x.Id).ToArray(),
        now,
        now,
        request.Style));
});

app.MapPost("/api/candidates/merge", async (
    CandidateSaveRequest request,
    ICloudStore store,
    ActivitySanitizer sanitizer,
    TimeProvider timeProvider,
    CancellationToken cancellationToken) =>
{
    if (request.Candidate.GenerationType != GenerationType.Merged ||
        request.Candidate.ParentCandidateIds.Count is < 2 or > 4)
    {
        return Results.BadRequest(new { error = "invalid_merge_candidate" });
    }

    var sanitized = sanitizer.Sanitize(request.Candidate.Content);
    if (sanitized.Risk is RiskLevel.Sensitive or RiskLevel.Blocked)
    {
        return Results.UnprocessableEntity(new { error = "sensitive_content", reasons = sanitized.Reasons });
    }

    var saved = request.Candidate with
    {
        Content = sanitized.SanitizedContent,
        Risk = sanitized.Risk,
        PrivacyScore = sanitized.PrivacyScore,
        Status = CandidateStatus.Pending,
        CreatedAtUtc = timeProvider.GetUtcNow(),
        UpdatedAtUtc = timeProvider.GetUtcNow()
    };
    await store.UpsertCandidateAsync(saved, cancellationToken);
    return Results.Created($"/api/candidates/{saved.Id}", saved);
});

app.MapPost("/api/candidates/{id}/rewrite-preview", async (
    string id,
    CandidateRewriteRequest request,
    ICloudStore store,
    IContentComposer composer,
    TimeProvider timeProvider,
    CancellationToken cancellationToken) =>
{
    var source = await store.GetCandidateAsync(id, cancellationToken);
    if (source is null)
    {
        return Results.NotFound();
    }

    var content = await composer.ComposeAsync([source.Content], "REWRITE", request.Style, cancellationToken);
    var now = timeProvider.GetUtcNow();
    return Results.Ok(source with
    {
        Id = Guid.NewGuid().ToString("N"),
        Content = content,
        Status = CandidateStatus.Draft,
        GenerationType = GenerationType.Rewrite,
        ParentCandidateIds = [source.Id],
        PromptOption = request.Style,
        CreatedAtUtc = now,
        UpdatedAtUtc = now
    });
});

app.MapPost("/api/push/subscribe", async (
    PushSubscriptionRequest request,
    ICloudStore store,
    TimeProvider timeProvider,
    CancellationToken cancellationToken) =>
{
    var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(request.Endpoint))).ToLowerInvariant();
    await store.SavePushSubscriptionAsync(new PushSubscriptionRecord(
        id,
        request.Endpoint,
        request.Keys.P256Dh,
        request.Keys.Auth,
        timeProvider.GetUtcNow()), cancellationToken);
    return Results.NoContent();
});

app.MapPost("/api/jobs/curate", async (CurationJobService job, CancellationToken cancellationToken) =>
    Results.Ok(new { created = await job.RunAsync(cancellationToken) }));
app.MapPost("/api/jobs/publish", async (PublishJobService job, CancellationToken cancellationToken) =>
    Results.Ok(new { published = await job.RunAsync(cancellationToken) }));

app.MapFallbackToFile("index.html");
await app.RunAsync();

static string? GetJobName(IReadOnlyList<string> arguments)
{
    for (var index = 0; index < arguments.Count - 1; index++)
    {
        if (arguments[index].Equals("--job", StringComparison.OrdinalIgnoreCase))
        {
            return arguments[index + 1].ToLowerInvariant();
        }
    }

    return null;
}

static bool FixedTimeEquals(string expected, string supplied)
{
    var expectedBytes = Encoding.UTF8.GetBytes(expected);
    var suppliedBytes = Encoding.UTF8.GetBytes(supplied);
    return expectedBytes.Length == suppliedBytes.Length &&
           CryptographicOperations.FixedTimeEquals(expectedBytes, suppliedBytes);
}

static async Task<IResult> TransitionAsync(
    string id,
    CandidateStatus target,
    string channel,
    ICloudStore store,
    TimeProvider timeProvider,
    CancellationToken cancellationToken)
{
    var existing = await store.GetCandidateAsync(id, cancellationToken);
    if (existing is null)
    {
        return Results.NotFound();
    }

    if (!CandidateWorkflow.CanTransition(existing.Status, target))
    {
        return Results.Conflict(new { error = "invalid_status_transition" });
    }

    if (target == CandidateStatus.Approved &&
        existing.Risk is RiskLevel.Sensitive or RiskLevel.Blocked)
    {
        return Results.UnprocessableEntity(new { error = "sensitive_candidate_cannot_be_approved" });
    }

    var updated = existing with { Status = target, UpdatedAtUtc = timeProvider.GetUtcNow() };
    await store.UpsertCandidateAsync(updated, cancellationToken);
    await store.AddApprovalHistoryAsync(new ApprovalHistoryRecord(
        Guid.NewGuid().ToString("N"),
        id,
        existing.Status,
        target,
        channel,
        "owner",
        timeProvider.GetUtcNow()), cancellationToken);
    return Results.Ok(updated);
}

static async Task<IReadOnlyCollection<ContentCandidate>> LoadCandidatesAsync(
    IEnumerable<string> ids,
    ICloudStore store,
    CancellationToken cancellationToken)
{
    var result = new List<ContentCandidate>();
    foreach (var id in ids.Distinct(StringComparer.Ordinal))
    {
        var candidate = await store.GetCandidateAsync(id, cancellationToken);
        if (candidate is not null)
        {
            result.Add(candidate);
        }
    }

    return result;
}
