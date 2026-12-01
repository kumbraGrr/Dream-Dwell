using System.Text.Json;
using Microsoft.Extensions.Configuration;

namespace Infrastructure.Services;

/// <summary>
/// Matches a WGS84 point to features in the GeoJSON produced by
/// <c>backend/Scripts/Shadows/scripts/precompute.py</c> (FeatureCollection with Polygon/MultiPolygon).
/// </summary>
public sealed class BuildingSunExposureReader
{
    private readonly IConfiguration _configuration;
    private readonly object _lock = new();
    private string? _cachedPath;
    private DateTime _cachedWriteUtc;
    private List<FeatureGeometry>? _cache;

    public BuildingSunExposureReader(IConfiguration configuration)
    {
        _configuration = configuration;
    }

    public Dictionary<string, double>? TryGetSunExposure(double longitude, double latitude)
    {
        var path = _configuration["Shadows:PrecomputedBuildingsJsonPath"];
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
            return null;

        var fullPath = System.IO.Path.GetFullPath(path);
        var writeUtc = File.GetLastWriteTimeUtc(fullPath);

        List<FeatureGeometry> features;
        lock (_lock)
        {
            if (_cache == null || _cachedPath != fullPath || _cachedWriteUtc != writeUtc)
            {
                _cache = LoadFeatures(fullPath);
                _cachedPath = fullPath;
                _cachedWriteUtc = writeUtc;
            }

            features = _cache;
        }

        foreach (var f in features)
        {
            if (PointInFeature(longitude, latitude, f))
                return f.Properties;
        }

        return null;
    }

    private static List<FeatureGeometry> LoadFeatures(string path)
    {
        var json = File.ReadAllText(path);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (!root.TryGetProperty("features", out var featuresEl) || featuresEl.ValueKind != JsonValueKind.Array)
            return new List<FeatureGeometry>();

        var list = new List<FeatureGeometry>();
        foreach (var feature in featuresEl.EnumerateArray())
        {
            if (!feature.TryGetProperty("geometry", out var geomEl))
                continue;
            if (!geomEl.TryGetProperty("type", out var typeEl))
                continue;
            var type = typeEl.GetString();
            if (type != "Polygon" && type != "MultiPolygon")
                continue;

            var polys = ParseGeometry(type, geomEl);
            if (polys.Count == 0)
                continue;

            var props = new Dictionary<string, double>(StringComparer.Ordinal);
            if (feature.TryGetProperty("properties", out var propsEl) &&
                propsEl.ValueKind == JsonValueKind.Object)
            {
                foreach (var p in propsEl.EnumerateObject())
                {
                    if (p.Value.ValueKind == JsonValueKind.Number && p.Value.TryGetDouble(out var d))
                        props[p.Name] = d;
                }
            }

            list.Add(new FeatureGeometry(polys, props));
        }

        return list;
    }

    private static List<List<List<double[]>>> ParseGeometry(string type, JsonElement geomEl)
    {
        var result = new List<List<List<double[]>>>();
        if (!geomEl.TryGetProperty("coordinates", out var coordsEl))
            return result;

        if (type == "Polygon")
        {
            var poly = ParsePolygonCoordinates(coordsEl);
            if (poly.Count > 0)
                result.Add(poly);
            return result;
        }

        // MultiPolygon
        foreach (var polyEl in coordsEl.EnumerateArray())
        {
            var poly = ParsePolygonCoordinates(polyEl);
            if (poly.Count > 0)
                result.Add(poly);
        }

        return result;
    }

    /// <summary>One polygon: list of rings (first exterior, rest holes).</summary>
    private static List<List<double[]>> ParsePolygonCoordinates(JsonElement polygonCoordsEl)
    {
        var rings = new List<List<double[]>>();
        foreach (var ringEl in polygonCoordsEl.EnumerateArray())
        {
            var ring = new List<double[]>();
            foreach (var ptEl in ringEl.EnumerateArray())
            {
                if (ptEl.GetArrayLength() < 2)
                    continue;
                var lon = ptEl[0].GetDouble();
                var lat = ptEl[1].GetDouble();
                ring.Add(new[] { lon, lat });
            }

            if (ring.Count >= 3)
                rings.Add(ring);
        }

        return rings;
    }

    private static bool PointInFeature(double x, double y, FeatureGeometry f)
    {
        foreach (var polyRings in f.Polygons)
        {
            if (polyRings.Count == 0)
                continue;
            if (PointInPolygonWithHoles(x, y, polyRings))
                return true;
        }

        return false;
    }

    private static bool PointInPolygonWithHoles(double x, double y, IReadOnlyList<List<double[]>> rings)
    {
        if (rings.Count == 0)
            return false;
        if (!PointInRing(x, y, rings[0]))
            return false;
        for (var i = 1; i < rings.Count; i++)
        {
            if (PointInRing(x, y, rings[i]))
                return false;
        }

        return true;
    }

    private static bool PointInRing(double x, double y, IReadOnlyList<double[]> ring)
    {
        var inside = false;
        for (var i = 0; i < ring.Count; i++)
        {
            var j = (i + ring.Count - 1) % ring.Count;
            var xi = ring[i][0];
            var yi = ring[i][1];
            var xj = ring[j][0];
            var yj = ring[j][1];
            if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi)
                inside = !inside;
        }

        return inside;
    }

    private sealed record FeatureGeometry(
        List<List<List<double[]>>> Polygons,
        Dictionary<string, double> Properties);
}
