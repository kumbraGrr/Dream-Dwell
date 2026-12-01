using Newtonsoft.Json.Linq;

namespace Core.Infrastructure.External.Routing.Valhalla.Isochrone;

/// <summary>
/// Valhalla isochrone GeoJSON geometry:
/// - LineString: coordinates = [[lon,lat], ...]
/// - Polygon (when request polygons=true): coordinates = [[[lon,lat], ...], ...] (rings; first = exterior)
/// - MultiPolygon: coordinates = [ polygon, ... ], polygon = [ rings... ]
/// </summary>
public class IsochroneGeometry
{
    public string Type { get; set; } = "";

    public JToken? Coordinates { get; set; }
}
