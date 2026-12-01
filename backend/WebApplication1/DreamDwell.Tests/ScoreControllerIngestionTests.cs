using DreamDwell.Controllers;
using DreamDwell.Services;
using System.Reflection;
using Xunit;

namespace DreamDwell.Tests;

public class ScoreControllerIngestionTests
{
    [Fact]
    public void PolygonRadiusFilter_ExcludesDistantPolygonButKeepsContainingPolygon()
    {
        var location = new LocationModel { Latitude = 45.81, Longitude = 15.98 };
        var containing = new PolygonPoiData
        {
            CenterLat = 46.0,
            CenterLon = 16.2,
            ContainsLocation = true
        };
        var near = new PolygonPoiData
        {
            CenterLat = 45.811,
            CenterLon = 15.981
        };
        var far = new PolygonPoiData
        {
            CenterLat = 45.84,
            CenterLon = 16.03
        };
        var group = new PolygonPoiGroup
        {
            AnalysisRadiusMeters = 500,
            Polygons = new List<PolygonPoiData> { containing, near, far }
        };

        var result = InvokeFilter(group, location);

        Assert.Contains(containing, result);
        Assert.Contains(near, result);
        Assert.DoesNotContain(far, result);
    }

    [Fact]
    public void PolygonRadiusFilter_HonorsContainsOnlyBeforeDistanceFiltering()
    {
        var location = new LocationModel { Latitude = 45.81, Longitude = 15.98 };
        var containing = new PolygonPoiData { ContainsLocation = true };
        var nearbyButOutside = new PolygonPoiData
        {
            CenterLat = 45.811,
            CenterLon = 15.981,
            ContainsLocation = false
        };
        var group = new PolygonPoiGroup
        {
            OnlyCountWhenContainsLocation = true,
            AnalysisRadiusMeters = 500,
            Polygons = new List<PolygonPoiData> { containing, nearbyButOutside }
        };

        var result = InvokeFilter(group, location);

        Assert.Equal(new[] { containing }, result);
    }

    private static List<PolygonPoiData> InvokeFilter(
        PolygonPoiGroup group,
        LocationModel location)
    {
        // FilterPolygonsForScience je preselio iz ScoreController u
        // ScienceScoreCalculator (PLAN-analiza-v2 BLOK 2) — ponašanje nije
        // dirano, samo dom.
        var method = typeof(ScienceScoreCalculator).GetMethod(
            "FilterPolygonsForScience",
            BindingFlags.Static | BindingFlags.NonPublic);

        Assert.NotNull(method);
        return Assert.IsType<List<PolygonPoiData>>(
            method.Invoke(null, new object[] { group, location }));
    }
}
