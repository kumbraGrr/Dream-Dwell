namespace Core.Infrastructure.Data.Models;

/// <summary>
/// Configuration for center proximity scoring. Singleton (one row, Id=1).
/// Blizina centru grada doprinosi ukupnoj ocjeni lokacije.
/// </summary>
public class CenterProximityConfig
{
    public int Id { get; set; } = 1;

    public bool Enabled { get; set; } = false;

    /// <summary>Latitude of city center (e.g. Trg bana Jelačića Zagreb).</summary>
    public double Latitude { get; set; } = 45.8131;

    /// <summary>Longitude of city center.</summary>
    public double Longitude { get; set; } = 15.9775;

    /// <summary>Decay factor in km: exp(-distance/L). Smaller L = closer matters more.</summary>
    public double DecayKm { get; set; } = 2.0;

    /// <summary>Weight in total score 0–1. E.g. 0.1 = 10% from center, 90% from categories.</summary>
    public double Weight { get; set; } = 0.1;

    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
