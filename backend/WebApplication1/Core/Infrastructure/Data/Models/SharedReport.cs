namespace Core.Infrastructure.Data.Models;

public class SharedReport
{
    public Guid Id { get; set; }

    public string LocationLabel { get; set; } = string.Empty;

    public double Latitude { get; set; }

    public double Longitude { get; set; }

    public string ScoreDataJson { get; set; } = "{}";

    public string? PriceStatsJson { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public DateTime? ExpiresAt { get; set; }
}
