using NetTopologySuite.Geometries;

namespace Core.Models;

/// <summary>
/// Building footprint from the <c>Buildings</c> table (geometry in WGS84 for map clients).
/// </summary>
public class BuildingAtLocationDto
{
    public int Id1 { get; set; }

    public string? Name { get; set; }

    public string? OsmId { get; set; }

    public string? Fclass { get; set; }

    public string? Type { get; set; }

    /// <summary>WGS84 multipolygon for MapLibre / deck.gl.</summary>
    public MultiPolygon Geometry { get; set; } = null!;
}

/// <summary>
/// Result of resolving a search point to a building and optional precomputed sun metrics.
/// </summary>
public class BuildingAtLocationResponse
{
    public BuildingAtLocationDto? Building { get; set; }

    /// <summary>
    /// When <see cref="Shadows:PrecomputedBuildingsJsonPath"/> is set and a matching feature is found
    /// (same WGS84 point-in-polygon as the scripts/shadows GeoJSON output).
    /// Keys are typically ISO dates (e.g. 2020-06-21); values are script-specific scores.
    /// </summary>
    public Dictionary<string, double>? SunExposure { get; set; }
}
