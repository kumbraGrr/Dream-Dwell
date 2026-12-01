using Core.Services.LocationScoring;

namespace Business.Services;

/// <summary>
/// Default implementation of location scoring logic.
/// This service is intentionally DB‑agnostic – callers are responsible for
/// providing POIs and category configuration.
/// </summary>
public class LocationScoringService : ILocationScoringService
{
    public double CalculateLocationScore(
        List<LocationPoi> poisInsideIsochrone,
        List<LocationCategoryConfig> categories,
        ScoringConfig config)
    {
        if (poisInsideIsochrone == null || poisInsideIsochrone.Count == 0)
        {
            return 1.0; // 1-10 scale: no data = minimum score
        }

        double totalScore = 0;

        foreach (var category in categories)
        {
            var poisInCat = poisInsideIsochrone
                .Where(p => p.CategoryId == category.Id)
                .ToList();

            if (!poisInCat.Any())
            {
                // No POIs for this category – it simply doesn't contribute.
                // If you want "missing" categories to reduce score, you can
                // incorporate NoPresentWeight from the DB when building
                // LocationCategoryConfig and subtract it here.
                continue;
            }

            // Use the nearest POI in this category.
            var bestPoi = poisInCat.OrderBy(p => p.DistanceMeters).First();

            double distanceScore = ComputeDistanceScore(bestPoi.DistanceMeters, config.MaxDistanceMeters);

            // Optional area‑based scoring (e.g. for parks / open spaces).
            double areaScore = 0;
            if (category.UseAreaScoring)
            {
                areaScore = ComputeAreaScore(poisInCat, config.ParkAreaScaleFactor);
            }

            // Apply category weight (treated as percentage 0–100).
            double weighted = (distanceScore + areaScore) * (category.Weight / 100.0);

            totalScore += weighted;
        }

        // totalScore is typically 0..1 (weighted sum). Scale to 1–10.
        return Math.Clamp(1.0 + Math.Min(1.0, totalScore) * 9.0, 1.0, 10.0);
    }

    private static double ComputeDistanceScore(double distanceMeters, double maxDistanceMeters)
    {
        if (distanceMeters >= maxDistanceMeters || maxDistanceMeters <= 0)
            return 0;

        // Linear decay: closer = higher score.
        return 1.0 - (distanceMeters / maxDistanceMeters);
    }

    private static double ComputeAreaScore(List<LocationPoi> pois, double parkAreaScaleFactor)
    {
        if (parkAreaScaleFactor <= 0)
        {
            return 0;
        }

        double totalArea = pois
            .Where(p => p.AreaSquareMeters.HasValue)
            .Sum(p => p.AreaSquareMeters!.Value);

        return totalArea * parkAreaScaleFactor;
    }
}

