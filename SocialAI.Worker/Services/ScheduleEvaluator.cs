using System.Globalization;

namespace SocialAI.Worker.Services;

public static class ScheduleEvaluator
{
    public static bool IsDue(DateTimeOffset nowUtc, TimeZoneInfo timeZone, string configuredTime)
    {
        if (!TimeOnly.TryParseExact(configuredTime, ["HH:mm", "H:mm"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var target))
        {
            return false;
        }

        var localNow = TimeZoneInfo.ConvertTime(nowUtc, timeZone);
        return localNow.Hour == target.Hour && localNow.Minute == target.Minute;
    }

    public static DateOnly GetLocalDate(DateTimeOffset nowUtc, TimeZoneInfo timeZone) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(nowUtc, timeZone).DateTime);
}
