using NetTopologySuite.Geometries;
using Newtonsoft.Json.Linq;

namespace Core.Infrastructure.External.Routing.Valhalla.Isochrone;

/// <summary>
/// Valhalla isochrone može vratiti GeoJSON LineString ili Polygon (npr. kad je u requestu polygons=true).
/// </summary>
public static class IsochroneGeometryParser
{
    public static LinearRing ToLinearRing(IsochroneGeometry? g)
    {
        if (g?.Coordinates == null || g.Coordinates.Type == JTokenType.Null)
            throw new InvalidOperationException("Isochrone geometry missing coordinates.");

        var type = (g.Type ?? "").Trim();
        if (string.Equals(type, "Polygon", StringComparison.OrdinalIgnoreCase))
        {
            var rings = (JArray)g.Coordinates;
            if (rings.Count == 0)
                throw new InvalidOperationException("Polygon isochrone has no rings.");
            var outer = (JArray)rings[0]!;
            return LinearRingFromLonLatRing(outer);
        }

        // Valhalla ponekad vraća MultiPolygon (npr. diskontinuirane obrasce); uzmi vanjski prsten prvog poligona.
        if (string.Equals(type, "MultiPolygon", StringComparison.OrdinalIgnoreCase))
        {
            var polys = (JArray)g.Coordinates;
            if (polys.Count == 0)
                throw new InvalidOperationException("MultiPolygon isochrone has no polygons.");
            var firstPolyRings = (JArray)polys[0]!;
            if (firstPolyRings.Count == 0)
                throw new InvalidOperationException("MultiPolygon isochrone polygon has no rings.");
            var outer = (JArray)firstPolyRings[0]!;
            return LinearRingFromLonLatRing(outer);
        }

        if (string.Equals(type, "LineString", StringComparison.OrdinalIgnoreCase))
        {
            var pts = (JArray)g.Coordinates;
            var coords = new Coordinate[pts.Count];
            for (var i = 0; i < pts.Count; i++)
            {
                var p = (JArray)pts[i]!;
                coords[i] = new Coordinate((double)p[0]!, (double)p[1]!);
            }
            return new LinearRing(coords);
        }

        throw new NotSupportedException($"Isochrone geometry type '{type}' is not supported.");
    }

    private static LinearRing LinearRingFromLonLatRing(JArray outer)
    {
        var coords = new Coordinate[outer.Count];
        for (var i = 0; i < outer.Count; i++)
        {
            var p = (JArray)outer[i]!;
            coords[i] = new Coordinate((double)p[0]!, (double)p[1]!);
        }
        return new LinearRing(coords);
    }
}
