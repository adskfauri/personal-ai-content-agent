using System.Collections.Concurrent;

namespace SocialAI.Worker.Services;

public sealed class DailyExecutionRegistry
{
    private readonly ConcurrentDictionary<string, byte> _executions = new(StringComparer.OrdinalIgnoreCase);

    public bool TryStart(string jobName, DateOnly localDate) => _executions.TryAdd($"{jobName}:{localDate:yyyy-MM-dd}", 0);
}
