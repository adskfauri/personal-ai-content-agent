using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SocialAI.Worker.Activities;
using SocialAI.Worker.AI;
using SocialAI.Worker.Data;
using SocialAI.Worker.Jobs;
using SocialAI.Worker.Options;
using SocialAI.Worker.Publishing;
using SocialAI.Worker.Services;
using SocialAI.Worker.Workers;

var builder = Host.CreateApplicationBuilder(args);

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<DailyExecutionRegistry>();
builder.Services.AddSingleton<HttpRetryExecutor>();
builder.Services.AddSingleton<DryRunWriter>();
builder.Services.AddSingleton<IValidateOptions<SocialPostingOptions>, SocialPostingOptionsValidator>();

AddValidatedOptions<GitHubOptions>(GitHubOptions.SectionName);
AddValidatedOptions<AiOptions>(AiOptions.SectionName);
AddValidatedOptions<ThreadsOptions>(ThreadsOptions.SectionName);
AddValidatedOptions<XOptions>(XOptions.SectionName);
AddValidatedOptions<SocialPostingOptions>(SocialPostingOptions.SectionName);
AddValidatedOptions<ExternalApiOptions>(ExternalApiOptions.SectionName);
AddValidatedOptions<ContentSafetyOptions>(ContentSafetyOptions.SectionName);
AddValidatedOptions<ConversationImportOptions>(ConversationImportOptions.SectionName);

var connectionString = builder.Configuration.GetConnectionString("SocialAI")
    ?? throw new InvalidOperationException("ConnectionStrings:SocialAI is required.");
builder.Services.AddDbContext<SocialAiDbContext>(options =>
    options.UseSqlServer(connectionString, sql => sql.EnableRetryOnFailure(3)));

var externalApi = builder.Configuration.GetSection(ExternalApiOptions.SectionName).Get<ExternalApiOptions>()
    ?? new ExternalApiOptions();
builder.Services
    .AddHttpClient(HttpClientNames.GitHub, (services, client) =>
    {
        var options = services.GetRequiredService<IOptions<GitHubOptions>>().Value;
        client.BaseAddress = new Uri(options.BaseUrl);
        client.Timeout = TimeSpan.FromSeconds(externalApi.TimeoutSeconds);
    });
builder.Services
    .AddHttpClient(HttpClientNames.CloudLlm, client =>
        client.Timeout = TimeSpan.FromSeconds(externalApi.TimeoutSeconds));
builder.Services
    .AddHttpClient(HttpClientNames.Threads, (services, client) =>
    {
        var options = services.GetRequiredService<IOptions<ThreadsOptions>>().Value;
        client.BaseAddress = new Uri(options.BaseUrl);
        client.Timeout = TimeSpan.FromSeconds(externalApi.TimeoutSeconds);
    });
builder.Services
    .AddHttpClient(HttpClientNames.X, (services, client) =>
    {
        var options = services.GetRequiredService<IOptions<XOptions>>().Value;
        client.BaseAddress = new Uri(options.BaseUrl);
        client.Timeout = TimeSpan.FromSeconds(externalApi.TimeoutSeconds);
    });

builder.Services.AddScoped<IActivityCollector, GitHubActivityCollector>();
builder.Services.AddScoped<IActivityCollector, ChatGptActivityCollector>();
builder.Services.AddScoped<IActivityCollector, CodexActivityCollector>();
builder.Services.AddScoped<ActivityCollectorService>();
builder.Services.AddScoped<CloudContentAnalyzer>();
builder.Services.AddScoped<LocalHybridContentAnalyzer>();
builder.Services.AddScoped<IContentAnalyzer>(services =>
{
    var mode = services.GetRequiredService<IOptions<AiOptions>>().Value.Mode;
    return string.Equals(mode, "LocalHybrid", StringComparison.OrdinalIgnoreCase)
        ? services.GetRequiredService<LocalHybridContentAnalyzer>()
        : services.GetRequiredService<CloudContentAnalyzer>();
});
builder.Services.AddScoped<ContentSafetyValidator>();
builder.Services.AddScoped<BusinessPrivacyFilter>();
builder.Services.AddScoped<DailyContentCurator>();
builder.Services.AddScoped<ISocialPublisher, ThreadsPublisher>();
builder.Services.AddScoped<ISocialPublisher, XPublisher>();
builder.Services.AddScoped<ActivityCollectJob>();
builder.Services.AddScoped<ContentGenerationJob>();
builder.Services.AddScoped<SocialPublishJob>();
builder.Services.AddHostedService<SocialAiWorker>();

var host = builder.Build();
if (await ManualPublishCommand.TryRunAsync(host.Services, args))
{
    return;
}

await host.RunAsync();

void AddValidatedOptions<TOptions>(string sectionName) where TOptions : class
{
    builder.Services
        .AddOptions<TOptions>()
        .BindConfiguration(sectionName)
        .ValidateDataAnnotations()
        .ValidateOnStart();
}
