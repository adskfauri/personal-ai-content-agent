using SocialAI.Worker.Publishing.Models;

namespace SocialAI.Worker.Publishing;

public interface ISocialPublisher
{
    string Platform { get; }

    Task<PublishResult> PublishAsync(string content, CancellationToken cancellationToken);
}
