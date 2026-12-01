namespace DreamDwell.Services;

public interface IH3ScoreService
{
    Task<HexScoreDto?> GetByCoordinatesAsync(double lat, double lon, int resolution, string? scoringVersion = null);

    /// <summary>
    /// Batch lookup za usporedbu (npr. presjek oglasa × hex) — jedan SQL gdje je moguće (H3 cell → PK join).
    /// </summary>
    Task<IReadOnlyList<HexScoreDto?>> GetBatchForCompareAsync(
        IReadOnlyList<(double Lat, double Lon)> points,
        int resolution,
        string? scoringVersion = null,
        CancellationToken cancellationToken = default);
    Task<List<HexHeatmapDto>> GetHeatmapAsync(
        double s, double w, double n, double e, int res, string? scoringVersion = null, string? rankScope = null);
    Task<List<HexScoreDto>> GetTopAsync(int n, string dimension, int resolution, string? scoringVersion = null);
    /// <summary>Statistika mreze; uz `zoneKey` samo nad tom zonom.</summary>
    Task<HexStatsDto> GetStatsAsync(int resolution, string? scoringVersion = null, string? zoneKey = null);
    Task<List<string>> GetVersionsAsync();
}
