namespace Core.Geo;
public class CoordinateModel
{
    public double Lat { get; set; }
    public double Lon { get; set; }

    /// <summary>
    /// Optional WGS84 building footprint (GeoJSON Polygon or MultiPolygon as a
    /// raw JSON string). When set, callers that perform "does this location
    /// fall inside zone X?" tests should use polygon-on-polygon overlap
    /// against this footprint instead of point-in-polygon against (Lat, Lon).
    ///
    /// Rationale: a clicked-point on or near a building edge frequently lands
    /// in a different land-use / settlement polygon than the actual building
    /// footprint. Using the building polygon (or its centroid as a fallback)
    /// produces results that match what the user sees on the map.
    ///
    /// Backward compatible: when null/empty, callers fall back to the
    /// original point-based logic.
    /// </summary>
    public string? BuildingGeometry { get; set; }

    public CoordinateModel()
    {

    }

    public CoordinateModel(double lat, double lon)
    {
        Lat = lat;
        Lon = lon;
    }
}
