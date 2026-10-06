using System.Globalization;
using Microsoft.Extensions.Options;

namespace SocialAI.Worker.Options;

public sealed class SocialPostingOptionsValidator : IValidateOptions<SocialPostingOptions>
{
    public ValidateOptionsResult Validate(string? name, SocialPostingOptions options)
    {
        var errors = new List<string>();
        ValidateTime(options.ActivityCollectTime, nameof(options.ActivityCollectTime));
        ValidateTime(options.CurationTime, nameof(options.CurationTime));
        ValidateTime(options.ContentGenerateTime, nameof(options.ContentGenerateTime));
        ValidateTime(options.ThreadsPostTime, nameof(options.ThreadsPostTime));
        ValidateTime(options.XPostTime, nameof(options.XPostTime));
        ValidateTimes(options.ThreadsPostTimes, nameof(options.ThreadsPostTimes));
        ValidateTimes(options.XPostTimes, nameof(options.XPostTimes));

        try
        {
            _ = TimeZoneInfo.FindSystemTimeZoneById(options.Timezone);
        }
        catch (TimeZoneNotFoundException)
        {
            errors.Add($"Timezone '{options.Timezone}' was not found on this server.");
        }
        catch (InvalidTimeZoneException)
        {
            errors.Add($"Timezone '{options.Timezone}' is invalid on this server.");
        }

        return errors.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(errors);

        void ValidateTimes(IReadOnlyCollection<string> values, string propertyName)
        {
            if (values.Count == 0)
            {
                errors.Add($"{propertyName} must contain at least one time.");
                return;
            }

            foreach (var value in values)
            {
                ValidateTime(value, propertyName);
            }
        }

        void ValidateTime(string value, string propertyName)
        {
            if (!TimeOnly.TryParseExact(
                    value,
                    ["HH:mm", "H:mm"],
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.None,
                    out _))
            {
                errors.Add($"{propertyName} must use HH:mm format.");
            }
        }
    }
}
