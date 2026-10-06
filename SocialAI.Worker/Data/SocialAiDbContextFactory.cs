using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace SocialAI.Worker.Data;

public sealed class SocialAiDbContextFactory : IDesignTimeDbContextFactory<SocialAiDbContext>
{
    public SocialAiDbContext CreateDbContext(string[] args)
    {
        var optionsBuilder = new DbContextOptionsBuilder<SocialAiDbContext>();
        var connectionString = Environment.GetEnvironmentVariable("ConnectionStrings__SocialAI")
            ?? "Server=(localdb)\\MSSQLLocalDB;Database=SocialAI;Trusted_Connection=True;TrustServerCertificate=True";

        optionsBuilder.UseSqlServer(connectionString);
        return new SocialAiDbContext(optionsBuilder.Options);
    }
}
