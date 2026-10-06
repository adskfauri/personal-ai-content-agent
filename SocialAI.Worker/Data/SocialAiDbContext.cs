using Microsoft.EntityFrameworkCore;
using SocialAI.Worker.Data.Entities;

namespace SocialAI.Worker.Data;

public sealed class SocialAiDbContext(DbContextOptions<SocialAiDbContext> options) : DbContext(options)
{
    public DbSet<ActivityItem> Activities => Set<ActivityItem>();
    public DbSet<ContentItem> Contents => Set<ContentItem>();
    public DbSet<PublishLog> PublishLogs => Set<PublishLog>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<ActivityItem>(entity =>
        {
            entity.ToTable("ACTIVITY");
            entity.HasKey(x => x.Id).HasName("PK_ACTIVITY");
            entity.Property(x => x.Id).HasColumnName("ID");
            entity.Property(x => x.Source).HasColumnName("SOURCE").HasMaxLength(30).IsRequired();
            entity.Property(x => x.ActivityType).HasColumnName("ACTIVITY_TYPE").HasMaxLength(50).IsRequired();
            entity.Property(x => x.Title).HasColumnName("TITLE").HasMaxLength(500).IsRequired();
            entity.Property(x => x.Content).HasColumnName("CONTENT").HasColumnType("nvarchar(max)").IsRequired();
            entity.Property(x => x.SourceId).HasColumnName("SOURCE_ID").HasMaxLength(200).IsRequired();
            entity.Property(x => x.SourceUrl).HasColumnName("SOURCE_URL").HasMaxLength(2000);
            entity.Property(x => x.ActivityDate).HasColumnName("ACTIVITY_DATE");
            entity.Property(x => x.Processed).HasColumnName("PROCESSED_YN").HasConversion(v => v ? "Y" : "N", v => v == "Y").HasMaxLength(1);
            entity.Property(x => x.RegisteredAt).HasColumnName("REG_DATE");
            entity.HasIndex(x => new { x.Source, x.SourceId }).IsUnique().HasDatabaseName("UX_ACTIVITY_SOURCE_SOURCE_ID");
            entity.HasIndex(x => new { x.Processed, x.ActivityDate }).HasDatabaseName("IX_ACTIVITY_PROCESSED_DATE");
        });

        modelBuilder.Entity<ContentItem>(entity =>
        {
            entity.ToTable("CONTENT");
            entity.HasKey(x => x.Id).HasName("PK_CONTENT");
            entity.Property(x => x.Id).HasColumnName("ID");
            entity.Property(x => x.Topic).HasColumnName("TOPIC").HasMaxLength(300).IsRequired();
            entity.Property(x => x.Summary).HasColumnName("SUMMARY").HasMaxLength(2000).IsRequired();
            entity.Property(x => x.ThreadsText).HasColumnName("THREADS_TEXT").HasMaxLength(3000).IsRequired();
            entity.Property(x => x.XText).HasColumnName("X_TEXT").HasMaxLength(1000).IsRequired();
            entity.Property(x => x.Category).HasColumnName("CATEGORY").HasMaxLength(100).IsRequired();
            entity.Property(x => x.ContentType).HasColumnName("CONTENT_TYPE").HasMaxLength(50).IsRequired();
            entity.Property(x => x.Problem).HasColumnName("PROBLEM").HasMaxLength(2000).IsRequired();
            entity.Property(x => x.Learning).HasColumnName("LEARNING").HasMaxLength(2000).IsRequired();
            entity.Property(x => x.Decision).HasColumnName("DECISION").HasMaxLength(2000).IsRequired();
            entity.Property(x => x.SourceActivityIds).HasColumnName("SOURCE_ACTIVITY_IDS").HasMaxLength(4000).IsRequired();
            entity.Property(x => x.SourceReferences).HasColumnName("SOURCE_REFERENCES").HasMaxLength(4000).IsRequired();
            entity.Property(x => x.Score).HasColumnName("SCORE");
            entity.Property(x => x.TechnicalValue).HasColumnName("TECHNICAL_VALUE");
            entity.Property(x => x.ShareValue).HasColumnName("SHARE_VALUE");
            entity.Property(x => x.MarketingValue).HasColumnName("MARKETING_VALUE");
            entity.Property(x => x.Novelty).HasColumnName("NOVELTY");
            entity.Property(x => x.PrivacyRisk).HasColumnName("PRIVACY_RISK");
            entity.Property(x => x.ScheduledAt).HasColumnName("SCHEDULED_AT");
            entity.Property(x => x.Sequence).HasColumnName("SEQUENCE");
            entity.Property(x => x.Status)
                .HasColumnName("STATUS")
                .HasConversion(
                    value => value == ContentStatus.PartialFailed ? "PARTIAL_FAILED" : value.ToString().ToUpperInvariant(),
                    value => value == "PARTIAL_FAILED" ? ContentStatus.PartialFailed : Enum.Parse<ContentStatus>(value, true))
                .HasMaxLength(30);
            entity.Property(x => x.ContentHash).HasColumnName("CONTENT_HASH").HasMaxLength(64).IsRequired();
            entity.Property(x => x.CreatedAt).HasColumnName("CREATED_AT");
            entity.HasIndex(x => x.ContentHash).IsUnique().HasDatabaseName("UX_CONTENT_CONTENT_HASH");
            entity.HasIndex(x => new { x.Status, x.CreatedAt }).HasDatabaseName("IX_CONTENT_STATUS_CREATED_AT");
        });

        modelBuilder.Entity<PublishLog>(entity =>
        {
            entity.ToTable("PUBLISH_LOG");
            entity.HasKey(x => x.Id).HasName("PK_PUBLISH_LOG");
            entity.Property(x => x.Id).HasColumnName("ID");
            entity.Property(x => x.ContentId).HasColumnName("CONTENT_ID");
            entity.Property(x => x.Platform).HasColumnName("PLATFORM").HasMaxLength(30).IsRequired();
            entity.Property(x => x.RemotePostId).HasColumnName("REMOTE_POST_ID").HasMaxLength(200);
            entity.Property(x => x.Status)
                .HasColumnName("STATUS")
                .HasConversion(
                    value => value.ToString().ToUpperInvariant(),
                    value => Enum.Parse<PublishStatus>(value, true))
                .HasMaxLength(30);
            entity.Property(x => x.HttpStatusCode).HasColumnName("HTTP_STATUS_CODE");
            entity.Property(x => x.ErrorMessage).HasColumnName("ERROR_MESSAGE").HasMaxLength(4000);
            entity.Property(x => x.RetryCount).HasColumnName("RETRY_COUNT");
            entity.Property(x => x.PublishedAt).HasColumnName("PUBLISHED_AT");
            entity.Property(x => x.RegisteredAt).HasColumnName("REG_DATE");
            entity.HasOne(x => x.Content).WithMany(x => x.PublishLogs).HasForeignKey(x => x.ContentId).OnDelete(DeleteBehavior.Cascade);
            entity.HasIndex(x => new { x.ContentId, x.Platform, x.Status }).HasDatabaseName("IX_PUBLISH_LOG_CONTENT_PLATFORM_STATUS");
        });
    }
}
