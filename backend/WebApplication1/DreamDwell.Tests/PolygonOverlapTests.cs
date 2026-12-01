using Core.Geo;
using NetTopologySuite.Geometries;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Behavioural spec for <see cref="PolygonOverlap"/>.
///
/// These tests describe what the report's land-use / settlement / zoning
/// logic NEEDS to do — they are intentionally written before the
/// implementation, so the implementation has a target to hit.
///
/// All coordinates here are synthetic flat HTRS96-like values (metres) so
/// the area math is intuitive — a 100×100 polygon has area 10 000.
/// </summary>
public class PolygonOverlapTests
{
    // ─── Test fixtures ─────────────────────────────────────────────────
    private static readonly GeometryFactory GF =
        NetTopologySuite.NtsGeometryServices.Instance.CreateGeometryFactory(3765);

    /// <summary>
    /// Axis-aligned rectangle from (x0,y0) to (x1,y1) in HTRS96 metres.
    /// </summary>
    private static Polygon Rect(double x0, double y0, double x1, double y1) =>
        GF.CreatePolygon(GF.CreateLinearRing(new[]
        {
            new Coordinate(x0, y0),
            new Coordinate(x1, y0),
            new Coordinate(x1, y1),
            new Coordinate(x0, y1),
            new Coordinate(x0, y0),
        }));

    // ════════════════════════════════════════════════════════════════════
    // ComputeOverlapRatios — what the report relies on for the
    // "Lokacija unutar zona" / "Planiranje i ograničenja" sections.
    // ════════════════════════════════════════════════════════════════════

    [Fact(DisplayName = "Building 100% inside a zone → one result with ratio 1.0")]
    public void Building_FullyInside_OneZone_ReturnsRatio1()
    {
        var building = Rect(10, 10, 20, 20);   // area 100
        var zone     = Rect( 0,  0, 50, 50);   // 50×50 surrounding zone

        var result = PolygonOverlap.ComputeOverlapRatios(building, new[] { (Geometry)zone });

        Assert.Single(result);
        Assert.Equal(1.0, result[0].OverlapRatio, precision: 3);
    }

    [Fact(DisplayName = "Building straddling 2 zones (70/30 split) → both reported, sorted desc")]
    public void Building_Straddling_TwoZones_BothReported()
    {
        // Building 0..100 × 0..10, area = 1000.
        // Zone A covers 0..70 × 0..100  → intersection 0..70 × 0..10 = 700 → 70 %
        // Zone B covers 70..200 × 0..100 → intersection 70..100 × 0..10 = 300 → 30 %
        var building = Rect(  0, 0, 100, 10);
        var zoneA    = Rect(  0, 0,  70, 100);
        var zoneB    = Rect( 70, 0, 200, 100);

        var result = PolygonOverlap.ComputeOverlapRatios(building, new Geometry[] { zoneA, zoneB });

        // Both above 10 % threshold, sorted ratio desc.
        Assert.Equal(2, result.Count);
        Assert.Equal(0.70, result[0].OverlapRatio, precision: 2);
        Assert.Equal(0.30, result[1].OverlapRatio, precision: 2);
    }

    [Fact(DisplayName = "Building 95/5 split → only the 95% zone (5% is below 10% threshold)")]
    public void Building_BelowThresholdSliver_IsOmitted()
    {
        // 95 % zone vs 5 % sliver: sliver should be dropped, not appear at all.
        var building = Rect(  0, 0, 100, 10);   // area 1000
        var zoneBig  = Rect(  0, 0,  95, 100);  // 95 % overlap
        var zoneTiny = Rect( 95, 0, 200, 100);  // 5 % overlap — below threshold

        var result = PolygonOverlap.ComputeOverlapRatios(building, new Geometry[] { zoneBig, zoneTiny });

        Assert.Single(result);
        Assert.Equal(0.95, result[0].OverlapRatio, precision: 2);
    }

    [Fact(DisplayName = "Building only touches zone boundary → zone NOT reported (touch != overlap)")]
    public void Building_TouchingBoundaryOnly_NotReported()
    {
        // Building 0..10 × 0..10 (area 100), zone starts at x=10 (shares edge x=10).
        // ST_Intersects returns TRUE for touching geometries, but actual
        // intersection AREA is zero — must be excluded.
        var building = Rect( 0,  0, 10, 10);
        var zone     = Rect(10,  0, 30, 30);

        var result = PolygonOverlap.ComputeOverlapRatios(building, new[] { (Geometry)zone });

        Assert.Empty(result);
    }

    [Fact(DisplayName = "Building completely outside every zone → empty result")]
    public void Building_CompletelyOutside_ReturnsEmpty()
    {
        var building = Rect(1000, 1000, 1010, 1010);
        var zone     = Rect(   0,    0,  100,  100);

        var result = PolygonOverlap.ComputeOverlapRatios(building, new[] { (Geometry)zone });

        Assert.Empty(result);
    }

    [Fact(DisplayName = "Three zones: one 100%, one 0%, one 50% → result has two, sorted desc")]
    public void MultipleZones_OnlyAboveThreshold_Returned()
    {
        var building = Rect(0, 0, 100, 100);   // area 10 000

        var zoneFull    = Rect(0, 0, 200, 200);   // 100 % overlap
        var zoneOutside = Rect(500, 500, 600, 600); // 0 % overlap
        var zoneHalf    = Rect(50, 0, 200, 200);  // 50 % overlap

        var result = PolygonOverlap.ComputeOverlapRatios(
            building, new Geometry[] { zoneFull, zoneOutside, zoneHalf });

        Assert.Equal(2, result.Count);
        Assert.Equal(1.00, result[0].OverlapRatio, precision: 2);
        Assert.Equal(0.50, result[1].OverlapRatio, precision: 2);
    }

    [Fact(DisplayName = "Building geometry with zero area → empty result (no division by zero)")]
    public void BuildingWithZeroArea_ReturnsEmpty()
    {
        // Degenerate "polygon" (a line) — area is zero.
        var degenerate = GF.CreateLineString(new[]
        {
            new Coordinate(0, 0),
            new Coordinate(10, 0),
        });
        var zone = Rect(-10, -10, 100, 100);

        var result = PolygonOverlap.ComputeOverlapRatios(degenerate, new[] { (Geometry)zone });

        Assert.Empty(result);
    }

    [Fact(DisplayName = "Null entries in configPolygons are skipped silently")]
    public void NullConfigPolygons_AreSkipped()
    {
        var building = Rect(0, 0, 100, 100);
        var zoneOk   = Rect(0, 0, 200, 200);

        var result = PolygonOverlap.ComputeOverlapRatios(
            building, new Geometry?[] { null, zoneOk, null }!);

        Assert.Single(result);
        Assert.Equal(1.0, result[0].OverlapRatio, precision: 3);
    }

    // ════════════════════════════════════════════════════════════════════
    // TryParseBuildingFootprint — never throws, must handle every kind of
    // garbage input we might get from the frontend.
    // ════════════════════════════════════════════════════════════════════

    [Fact(DisplayName = "Parse Polygon GeoJSON → returns Footprint + Centroid in HTRS96")]
    public void Parse_Polygon_ReturnsFootprintAndCentroid()
    {
        // A small polygon in Zagreb-ish lon/lat. We only check non-null and
        // SRID; transform exactness is the TransformService's responsibility.
        const string poly = @"
        {
          ""type"": ""Polygon"",
          ""coordinates"": [[
            [16.000, 45.820],
            [16.001, 45.820],
            [16.001, 45.821],
            [16.000, 45.821],
            [16.000, 45.820]
          ]]
        }";

        var (footprint, centroid) = PolygonOverlap.TryParseBuildingFootprint(poly);

        Assert.NotNull(footprint);
        Assert.False(footprint!.IsEmpty);
        Assert.Equal(3765, footprint.SRID);
        Assert.NotNull(centroid);
        Assert.Equal(3765, centroid!.SRID);
    }

    [Fact(DisplayName = "Parse MultiPolygon GeoJSON → returns Footprint + Centroid in HTRS96")]
    public void Parse_MultiPolygon_ReturnsFootprintAndCentroid()
    {
        const string multi = @"
        {
          ""type"": ""MultiPolygon"",
          ""coordinates"": [
            [[[16.000,45.820],[16.001,45.820],[16.001,45.821],[16.000,45.821],[16.000,45.820]]],
            [[[16.002,45.822],[16.003,45.822],[16.003,45.823],[16.002,45.823],[16.002,45.822]]]
          ]
        }";

        var (footprint, centroid) = PolygonOverlap.TryParseBuildingFootprint(multi);

        Assert.NotNull(footprint);
        Assert.IsType<MultiPolygon>(footprint);
        Assert.Equal(3765, footprint!.SRID);
        Assert.NotNull(centroid);
    }

    [Theory(DisplayName = "Null / empty / whitespace inputs return (null, null)")]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("\t\n")]
    public void Parse_EmptyInput_ReturnsNulls(string? input)
    {
        var (footprint, centroid) = PolygonOverlap.TryParseBuildingFootprint(input);

        Assert.Null(footprint);
        Assert.Null(centroid);
    }

    [Theory(DisplayName = "Malformed JSON returns (null, null) instead of throwing")]
    [InlineData("not json")]
    [InlineData("{")]
    [InlineData("{\"type\":}")]
    [InlineData("[1,2,3]")]
    public void Parse_MalformedJson_ReturnsNulls(string input)
    {
        var (footprint, centroid) = PolygonOverlap.TryParseBuildingFootprint(input);

        Assert.Null(footprint);
        Assert.Null(centroid);
    }

    [Fact(DisplayName = "Unsupported geometry type (Point) returns (null, null)")]
    public void Parse_PointGeometry_ReturnsNulls()
    {
        const string pt = @"{ ""type"": ""Point"", ""coordinates"": [16.0, 45.8] }";

        var (footprint, centroid) = PolygonOverlap.TryParseBuildingFootprint(pt);

        Assert.Null(footprint);
        Assert.Null(centroid);
    }

    [Fact(DisplayName = "GeoJSON with non-closing ring still parses (auto-closed)")]
    public void Parse_OpenRing_AutoCloses()
    {
        // Last point != first point — GeoJSON technically requires closure,
        // but the parser closes automatically so dropped trailing points don't break parsing.
        const string openRing = @"
        {
          ""type"": ""Polygon"",
          ""coordinates"": [[
            [16.000, 45.820],
            [16.001, 45.820],
            [16.001, 45.821],
            [16.000, 45.821]
          ]]
        }";

        var (footprint, _) = PolygonOverlap.TryParseBuildingFootprint(openRing);

        Assert.NotNull(footprint);
        Assert.False(footprint!.IsEmpty);
    }
}
