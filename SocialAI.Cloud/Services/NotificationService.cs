using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Options;
using SocialAI.Cloud.Domain;
using SocialAI.Cloud.Options;
using SocialAI.Cloud.Storage;
using WebPush;

namespace SocialAI.Cloud.Services;

public sealed class NotificationService(
    ICloudStore store,
    IOptions<PushOptions> pushOptions,
    IOptions<TelegramOptions> telegramOptions,
    IHttpClientFactory httpClientFactory,
    ILogger<NotificationService> logger)
{
    public async Task NotifyAsync(
        string eventId,
        string title,
        string body,
        string url,
        CancellationToken cancellationToken)
    {
        if (!await store.TryRecordNotificationAsync(eventId, cancellationToken))
        {
            return;
        }

        var pushSucceeded = await SendPushAsync(title, body, url, cancellationToken);
        if (!pushSucceeded)
        {
            await SendTelegramAsync(title, body, url, cancellationToken);
        }
    }

    private async Task<bool> SendPushAsync(
        string title,
        string body,
        string url,
        CancellationToken cancellationToken)
    {
        var options = pushOptions.Value;
        if (string.IsNullOrWhiteSpace(options.Subject) ||
            string.IsNullOrWhiteSpace(options.PublicKey) ||
            string.IsNullOrWhiteSpace(options.PrivateKey))
        {
            return false;
        }

        var subscriptions = await store.GetPushSubscriptionsAsync(cancellationToken);
        if (subscriptions.Count == 0)
        {
            return false;
        }

        var payload = JsonSerializer.Serialize(new { title, body, url });
        var vapid = new VapidDetails(options.Subject, options.PublicKey, options.PrivateKey);
        var client = new WebPushClient();
        var success = false;
        foreach (var subscription in subscriptions)
        {
            try
            {
                await client.SendNotificationAsync(
                    new PushSubscription(subscription.Endpoint, subscription.P256Dh, subscription.Auth),
                    payload,
                    vapid,
                    cancellationToken);
                success = true;
            }
            catch (WebPushException exception)
            {
                logger.LogWarning(
                    "Push delivery failed. SubscriptionId={SubscriptionId}, Status={Status}",
                    subscription.Id,
                    exception.StatusCode);
            }
        }

        return success;
    }

    private async Task SendTelegramAsync(
        string title,
        string body,
        string url,
        CancellationToken cancellationToken)
    {
        var options = telegramOptions.Value;
        if (!options.Enabled ||
            string.IsNullOrWhiteSpace(options.BotToken) ||
            string.IsNullOrWhiteSpace(options.ChatId))
        {
            return;
        }

        var endpoint = $"https://api.telegram.org/bot{options.BotToken}/sendMessage";
        var response = await httpClientFactory.CreateClient("Telegram").PostAsJsonAsync(
            endpoint,
            new
            {
                chat_id = options.ChatId,
                text = $"{title}\n\n{body}\n\n{url}",
                disable_web_page_preview = true
            },
            cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            logger.LogWarning("Telegram fallback failed. Status={Status}", response.StatusCode);
        }
    }
}
