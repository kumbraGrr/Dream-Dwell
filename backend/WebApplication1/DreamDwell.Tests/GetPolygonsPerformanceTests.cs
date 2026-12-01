using Business.Services.GenericServices;
using DreamDwell.Services;
using NetTopologySuite.Geometries;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// `get-polygons` je oko Gospodske 32 (27. 10. 2026.) prelazio 60 s i nginx ga
/// je rezao — izvještaj je izlazio bez zona i zelenila. Dva uzroka u kodu:
/// iterativna unija cijelih poligona za pokrivenost i `ST_SetSRID(geom, …)`
/// nad stupcem, koji onemogućuje prostorni indeks. Ovi testovi drže da se
/// nijedno ne vrati, a da rezultat ostane isti.
/// </summary>
public class GetPolygonsPerformanceTests
{
    private static readonly GeometryFactory F = new(new PrecisionModel(), 3765);

    private static Polygon Square(double x, double y, double size) => F.CreatePolygon(new[]
    {
        new Coordinate(x, y), new Coordinate(x + size, y), new Coordinate(x + size, y + size),
        new Coordinate(x, y + size), new Coordinate(x, y),
    });

    /// <summary>Stara formula, doslovno: unija cijelih poligona pa presjek s krugom.</summary>
    private static double OldPercent(Polygon circle, IEnumerable<Geometry> polys)
    {
        Geometry? union = null;
        foreach (var g in polys.Where(p => p.Intersects(circle)))
            union = union == null ? g : union.Union(g);
        return union == null || union.IsEmpty
            ? 0.0
            : Math.Round(circle.Intersection(union).Area / circle.Area * 100.0, 2);
    }

    [Fact]
    public void Pokrivenost_IstaKaoStaraFormula_IKadSePoligoniPreklapajuIIzlazeIzKruga()
    {
        var circle = (Polygon)F.CreatePoint(new Coordinate(0, 0)).Buffer(500, 32);
        var polys = new List<Geometry>
        {
            Square(-800, -100, 1000),   // velika „šuma" koja izlazi daleko izvan kruga
            Square(-200, -300, 400),    // preklapa se s prvom
            Square(300, 300, 100),      // djelomično u krugu
            Square(5000, 5000, 100),    // potpuno izvan
        };

        var expected = OldPercent(circle, polys);
        Assert.True(expected > 0);
        Assert.Equal(expected, PolygonCoverageCalculator.Percent(circle, polys), 2);
    }

    [Fact]
    public void Pokrivenost_PraznoINullJeNula()
    {
        var circle = (Polygon)F.CreatePoint(new Coordinate(0, 0)).Buffer(500, 32);
        Assert.Equal(0.0, PolygonCoverageCalculator.Percent(circle, new Geometry?[] { null, Square(9000, 9000, 10) }));
    }

    [Fact]
    public void ProstorniUpiti_NeOmatajuStupacPaSmijuKoristitiIndeks()
    {
        var svc = new ConfigurationService(null!, null!, null!, null!);
        var cols = new List<string> { "naziv" };
        var queries = new[]
        {
            svc.BuildQuery("Forests", cols),
            svc.BuildTypedQuery("Forests", cols, "fclass"),
            svc.BuildPolygonQuery("Forests", cols, "fclass"),
            svc.BuildGroupedQuery("Forests", cols),
            svc.BuildTypedQueryWithFiltering("Forests", cols, "fclass", new List<string> { "forest" }),
        };

        foreach (var q in queries)
        {
            // Funkcija nad stupcem = puni sken tablice bez obzira na indeks.
            Assert.DoesNotContain("ST_SetSRID(geom", q);
            Assert.Contains("(SELECT Find_SRID('public', 'Forests', 'geom'))", q);
        }
    }
}
