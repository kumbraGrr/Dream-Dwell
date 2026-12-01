using GeoAPI.CoordinateSystems.Transformations;
using NetTopologySuite.Geometries;
using ProjNet.CoordinateSystems;
using ProjNet.CoordinateSystems.Transformations;
using System.Text.Json;

namespace Core.Geo;

/// <summary>
/// One config polygon overlap result. <see cref="OverlapRatio"/> is the
/// fraction of the building footprint area that falls inside the polygon —
/// 0.0 means no overlap, 1.0 means the building is entirely inside the polygon.
/// </summary>
public record ZoneOverlap(Geometry ConfigPolygon, double OverlapRatio);

/// <summary>
/// Pure geometric helpers for "is this building inside this configuration
/// zone?" testing. Designed so the same logic is used by:
///   • <c>/api/Config/get-polygons</c> when computing <c>containsSearchedLocation</c>,
///   • the report's land-use / settlement / planned-use sections,
///   • any future overlap-based feature (e.g. zoning compliance).
///
/// Spec (driven by the report's business rules):
///   1. If a building footprint is supplied, compute overlap RATIOS, not a
///      single bool. A building can legitimately straddle multiple zones; the
///      report renders each zone with its percentage (e.g. "70 % Stambena,
///      30 % Park").
///   2. Only zones with overlap ≥ <see cref="MinimumOverlapRatio"/> (10 %)
///      are reported. Below that we treat the contact as boundary noise.
///   3. Touching geometries (intersection area = 0) NEVER count as overlap,
///      even though <c>ST_Intersects</c> returns true for them.
///   4. The result is sorted by overlap ratio descending so the dominant zone
///      reads first in the report.
/// </summary>
public static class PolygonOverlap
{
    /// <summary>
    /// Minimum overlap ratio for a configuration polygon to be reported as
    /// containing the building. Below this, the contact is treated as
    /// boundary noise (touching edges, rounding artefacts).
    /// </summary>
    public const double MinimumOverlapRatio = 0.10;

    // HTRS96 factory — all output geometries carry SRID 3765.
    private static readonly GeometryFactory _gf3765 =
        NetTopologySuite.NtsGeometryServices.Instance.CreateGeometryFactory(3765);

    // Cached WGS84 → HTRS96 transform (same WKT as Business.TransformService).
    private static readonly ICoordinateTransformation _wgs84ToHtrs96 = BuildTransform();

    /// <summary>
    /// Prag „bitnog preklapanja" za odgovor DA/NE na pitanje sadrži li zona
    /// zgradu. Razlikuje se od <see cref="MinimumOverlapRatio"/> namjerno:
    /// 10 % je dovoljno da se zona SPOMENE u izvještaju („30 % Park"), ali
    /// premalo da se tvrdi kako zgrada u njoj JEST.
    /// </summary>
    public const double SubstantialOverlapThreshold = 0.5;

    // ─── public API ──────────────────────────────────────────────────────────

    /// <summary>
    /// Sadrži li konfiguracijski poligon lokaciju — JEDINO mjesto na kojem se
    /// na to pitanje odgovara.
    ///
    /// ZAŠTO JE OVDJE
    /// ──────────────
    /// Isto pravilo je do 6. 9. 2026. postojalo DVAPUT: u
    /// <c>ConfigController</c> s preklapanjem tlocrta, i u
    /// <c>CustomerScoreService</c> samo po točki, uz komentar „kupčeva analiza
    /// nema tlocrt". Posljedica je bila da ista adresa daje različitu ocjenu na
    /// `/map`, na `/analiza` i na ekranu za ugađanje — jer se razlikovalo koje
    /// zone sadrže lokaciju, a time i udaljenosti koje ulaze u ocjenu.
    /// Za rizične kategorije (buka, opasnosti) razlika između „na 0 m" i
    /// stvarne udaljenosti mijenja ocjenu za bodove.
    ///
    /// REDOSLIJED ODLUČIVANJA
    ///  1. tlocrt zgrade i preklapanje ≥ <see cref="SubstantialOverlapThreshold"/>;
    ///     puko dodirivanje ruba nije sadržavanje, pa `Intersects` sam ne valja;
    ///  2. centroid zgrade unutar poligona — kad je preklapanje ispod praga,
    ///     ali je središte zgrade ipak unutra;
    ///  3. gola točka (adresa) — kad tlocrta nema.
    /// </summary>
    /// <param name="centroidToWgs84">
    /// Pretvorba centroida u WGS84, za obrambenu granu kad poligon nije u
    /// HTRS96. `Core` ne smije ovisiti o `Business`, pa transformacija dolazi
    /// izvana; `null` tu granu preskače.
    /// </param>
    public static bool ContainsLocation(
        Geometry configPolygon,
        Geometry? footprintHtrs96,
        Point? centroidHtrs96,
        Point pointWgs84,
        Point pointHtrs96,
        Func<Point, Point?>? centroidToWgs84 = null)
    {
        if (configPolygon == null) return false;

        if (footprintHtrs96 != null && configPolygon.SRID == 3765)
        {
            try
            {
                // Jeftino odbijanje po okviru prije skupog presjeka.
                if (!configPolygon.EnvelopeInternal.Intersects(footprintHtrs96.EnvelopeInternal))
                {
                    return centroidHtrs96 != null && configPolygon.Contains(centroidHtrs96);
                }

                var footprintArea = footprintHtrs96.Area;
                if (footprintArea > 0 && configPolygon.Intersects(footprintHtrs96))
                {
                    var intersection = configPolygon.Intersection(footprintHtrs96);
                    if (intersection != null && !intersection.IsEmpty)
                    {
                        var ratio = intersection.Area / footprintArea;
                        if (ratio >= SubstantialOverlapThreshold) return true;
                    }
                }

                if (centroidHtrs96 != null && configPolygon.Contains(centroidHtrs96)) return true;
                return false;
            }
            catch
            {
                // Geometrijski kvar nije razlog da nema odgovora — pada na točku.
            }
        }

        if (footprintHtrs96 != null && centroidHtrs96 != null && centroidToWgs84 != null)
        {
            try
            {
                var centroidWgs = centroidToWgs84(centroidHtrs96);
                if (centroidWgs != null && configPolygon.Contains(centroidWgs)) return true;
            }
            catch { /* pada na točku */ }
        }

        var pointForContains = configPolygon.SRID == 3765 ? pointHtrs96 : pointWgs84;
        return configPolygon.Contains(pointForContains);
    }

    /// <summary>
    /// Returns every configuration polygon whose intersection with the
    /// building footprint covers ≥ <see cref="MinimumOverlapRatio"/> of the
    /// building's area, paired with that ratio. Result is sorted by ratio
    /// descending. Polygons with zero area, null geometries, or below-threshold
    /// overlap are omitted entirely.
    /// </summary>
    /// <param name="buildingHtrs96">Building footprint in HTRS96 (SRID 3765).</param>
    /// <param name="configPolygons">Configuration polygons in HTRS96.</param>
    public static IReadOnlyList<ZoneOverlap> ComputeOverlapRatios(
        Geometry buildingHtrs96,
        IEnumerable<Geometry> configPolygons)
    {
        if (buildingHtrs96 == null || buildingHtrs96.IsEmpty || buildingHtrs96.Area <= 0)
            return Array.Empty<ZoneOverlap>();

        var results = new List<ZoneOverlap>();

        foreach (var zone in configPolygons)
        {
            if (zone == null || zone.IsEmpty) continue;

            var intersection = buildingHtrs96.Intersection(zone);
            if (intersection == null || intersection.IsEmpty || intersection.Area <= 0)
                continue;

            double ratio = intersection.Area / buildingHtrs96.Area;
            if (ratio < MinimumOverlapRatio) continue;

            results.Add(new ZoneOverlap(zone, ratio));
        }

        return results.OrderByDescending(r => r.OverlapRatio).ToList();
    }

    /// <summary>
    /// Parse a GeoJSON Polygon / MultiPolygon string (assumed WGS84) and
    /// return the building footprint in HTRS96 plus its centroid.
    ///
    /// Never throws. Returns <c>(null, null)</c> when:
    ///   • input is null / empty / whitespace,
    ///   • JSON is malformed,
    ///   • geometry type is anything other than Polygon or MultiPolygon,
    ///   • resulting geometry is empty after parsing.
    /// </summary>
    public static (Geometry? Footprint, Point? Centroid) TryParseBuildingFootprint(string? geoJson)
    {
        if (string.IsNullOrWhiteSpace(geoJson)) return (null, null);

        try
        {
            using var doc = JsonDocument.Parse(geoJson);
            var root = doc.RootElement;

            if (!root.TryGetProperty("type", out var typeProp)) return (null, null);
            var type = typeProp.GetString();

            if (!root.TryGetProperty("coordinates", out var coordsProp)) return (null, null);

            Geometry footprint = type switch
            {
                "Polygon"      => ParsePolygon(coordsProp),
                "MultiPolygon" => ParseMultiPolygon(coordsProp),
                _              => throw new ArgumentException($"Unsupported type: {type}"),
            };

            if (footprint.IsEmpty) return (null, null);

            footprint.SRID = 3765;
            var centroid = footprint.Centroid;
            centroid.SRID = 3765;

            return (footprint, centroid);
        }
        catch
        {
            return (null, null);
        }
    }

    // ─── GeoJSON parsing helpers ─────────────────────────────────────────────

    // Read a single [lon, lat] GeoJSON position into WGS84 coordinates then
    // immediately project to HTRS96.
    private static Coordinate ReadAndProjectCoord(JsonElement position)
    {
        var lon = position[0].GetDouble();
        var lat = position[1].GetDouble();
        var pt  = _wgs84ToHtrs96.MathTransform.Transform(new[] { lon, lat });
        return new Coordinate(pt[0], pt[1]);
    }

    private static LinearRing ParseRing(JsonElement ringElement)
    {
        var coords = ringElement.EnumerateArray()
            .Select(ReadAndProjectCoord)
            .ToList();

        // GeoJSON rings should be closed, but tolerate open rings by auto-closing.
        if (coords.Count > 0 && !coords[0].Equals2D(coords[^1]))
            coords.Add(new Coordinate(coords[0]));

        return _gf3765.CreateLinearRing(coords.ToArray());
    }

    private static Polygon ParsePolygon(JsonElement coordsElement)
    {
        var rings = coordsElement.EnumerateArray().ToList();
        var shell = ParseRing(rings[0]);
        var holes = rings.Skip(1).Select(ParseRing).ToArray();
        return _gf3765.CreatePolygon(shell, holes);
    }

    private static MultiPolygon ParseMultiPolygon(JsonElement coordsElement)
    {
        var polys = coordsElement.EnumerateArray()
            .Select(ParsePolygon)
            .ToArray();
        return _gf3765.CreateMultiPolygon(polys);
    }

    // ─── static initializer ──────────────────────────────────────────────────

    private static ICoordinateTransformation BuildTransform()
    {
        const string htrs96Wkt =
            "PROJCS[\"HTRS96 / Croatia TM\",GEOGCS[\"HTRS96\",DATUM[\"Croatian_Terrestrial_Reference_System\"," +
            "SPHEROID[\"GRS 1980\",6378137,298.257222101],TOWGS84[0,0,0,0,0,0,0]]," +
            "PRIMEM[\"Greenwich\",0,AUTHORITY[\"EPSG\",\"8901\"]]," +
            "UNIT[\"degree\",0.0174532925199433,AUTHORITY[\"EPSG\",\"9122\"]]," +
            "AUTHORITY[\"EPSG\",\"4761\"]]," +
            "PROJECTION[\"Transverse_Mercator\"]," +
            "PARAMETER[\"latitude_of_origin\",0]," +
            "PARAMETER[\"central_meridian\",16.5]," +
            "PARAMETER[\"scale_factor\",0.9999]," +
            "PARAMETER[\"false_easting\",500000]," +
            "PARAMETER[\"false_northing\",0]," +
            "UNIT[\"metre\",1,AUTHORITY[\"EPSG\",\"9001\"]]," +
            "AXIS[\"Easting\",EAST],AXIS[\"Northing\",NORTH]," +
            "AUTHORITY[\"EPSG\",\"3765\"]]";

        var csf    = new CoordinateSystemFactory();
        var wgs84  = GeographicCoordinateSystem.WGS84;
        var htrs96 = csf.CreateFromWkt(htrs96Wkt);
        return new CoordinateTransformationFactory().CreateFromCoordinateSystems(wgs84, htrs96);
    }
}
