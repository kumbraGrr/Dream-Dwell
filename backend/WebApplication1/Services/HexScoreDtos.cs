namespace DreamDwell.Services;

public record HexScoreDto(
    string H3Index,
    double CenterLat,
    double CenterLon,
    double TotalScore,
    // null = postotak ne postoji (heksagon bez ranga). Nikad 50 kao zamjena.
    double? PercentileRank,
    double? ScoreMobility,
    double? ScoreAmenities,
    double? ScoreEducation,
    double? ScoreHealth,
    double? ScoreEnvironment,
    double? ScoreSafety,
    Dictionary<string, CategoryHexScoreDto> CategoryScores,
    string ScoringVersion,
    DateTime ComputedAt,
    Dictionary<string, double>? ZonePercentiles = null,
    string? PrimaryZoneKey = null
);

public record HexHeatmapDto(
    string H3Index,
    double CenterLat,
    double CenterLon,
    double TotalScore,
    double PercentileRank,
    int Decile,
    double? ScoreMobility,
    double? ScoreAmenities,
    double? ScoreEducation,
    double? ScoreHealth,
    double? ScoreEnvironment,
    double? ScoreSafety,
    string? Boundary
);

public record CategoryHexScoreDto(
    double Score,
    int Count,
    double? NearestKm,
    double Quality,
    string Method,
    bool IsNegative = false,
    string CategoryName = ""
);

public record HexStatsDto(
    int HexCount,
    double AvgScore,
    double MinScore,
    double MaxScore,
    string LatestVersion,
    DateTime? LastComputed
);

public record CoordinateRequest(double Lat, double Lon);
