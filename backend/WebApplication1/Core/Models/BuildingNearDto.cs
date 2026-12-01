using NetTopologySuite.Geometries;

namespace Core.Models;

/// <summary>
/// Građevina u radijusu od točke pretrage (WGS84 geometrija za kartu).
/// </summary>
public class BuildingNearDto
{
    public int Id1 { get; set; }

    public string? Name { get; set; }

    public string? OsmId { get; set; }

    public string? Fclass { get; set; }

    public string? Type { get; set; }

    /// <summary>Udaljenost točke pretrage do najbližeg dijela poligona (metri, HTRS96).</summary>
    public double DistanceMeters { get; set; }

    public double CentroidLat { get; set; }

    public double CentroidLon { get; set; }

    /// <summary>Footprint u WGS84 za fill na karti.</summary>
    public MultiPolygon Geometry { get; set; } = null!;
}
