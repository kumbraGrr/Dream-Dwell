using System.Collections.Generic;

namespace Core.Services.LocationScoring;

/// <summary>
/// Basic POI model used for location scoring.
/// Distances are assumed to be pre‑calculated (e.g. from isochrone or routing logic).
/// </summary>
public class LocationPoi
{
    public int CategoryId { get; set; }
    public double DistanceMeters { get; set; }
    public double? AreaSquareMeters { get; set; }
}

/// <summary>
/// Category configuration used by the location scoring service.
/// This is typically mapped from the <see cref="Core.Infrastructure.Data.Models.Categories"/> entity.
/// </summary>
public class LocationCategoryConfig
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;

    /// <summary>
    /// Overall importance of the category in the total location score.
    /// This is treated as a percentage (0–100) in the scoring formula.
    /// </summary>
    public double Weight { get; set; }

    /// <summary>
    /// Whether this category should use area‑based scoring in addition to distance.
    /// </summary>
    public bool UseAreaScoring { get; set; }
}

/// <summary>
/// Global scoring configuration for distance and area scaling.
/// </summary>
public class ScoringConfig
{
    /// <summary>
    /// Maximum distance (in meters) after which POIs no longer contribute to the score.
    /// </summary>
    public double MaxDistanceMeters { get; set; } = 1000.0;

    /// <summary>
    /// Scale factor for area‑based contribution (used for parks / open spaces).
    /// </summary>
    public double ParkAreaScaleFactor { get; set; } = 0.0001;
}

public interface ILocationScoringService
{
    /// <summary>
    /// Calculates an overall location score (1–10) for a set of POIs and category configs.
    /// </summary>
    /// <param name="poisInsideIsochrone">POIs that are reachable from the location (e.g. inside an isochrone).</param>
    /// <param name="categories">Category configuration with weights and flags.</param>
    /// <param name="config">Global scoring configuration (distance and area parameters).</param>
    /// <returns>Location score in the 1–10 range.</returns>
    double CalculateLocationScore(
        List<LocationPoi> poisInsideIsochrone,
        List<LocationCategoryConfig> categories,
        ScoringConfig config);
}


