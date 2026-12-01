using Core.Geo;
using NetTopologySuite.Geometries;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Korajca 37: stupci 10 i 15 min autom bili su jednaki pješačkom stupcu jer se
/// brojalo nad točkama iz 15 minuta HODA. Ovdje se broji nad izokronama auta.
/// </summary>
public class CarReachCounterTests
{
    private static readonly GeometryFactory F = new(new PrecisionModel(), 3765);

    private static Geometry Square(double half) => F.CreatePolygon(new[]
    {
        new Coordinate(-half, -half), new Coordinate(half, -half),
        new Coordinate(half, half), new Coordinate(-half, half), new Coordinate(-half, -half),
    });

    private static Point P(double x, double y) => F.CreatePoint(new Coordinate(x, y));

    private static readonly Dictionary<int, Geometry> Contours = new()
    {
        [5] = Square(1000), [10] = Square(3000), [15] = Square(6000),
    };

    [Fact]
    public void Broji_po_pragovima_i_stupci_se_razlikuju()
    {
        var rows = CarReachCounter.Count(new[]
        {
            (1, (IEnumerable<Point>)new[] { P(10, 10), P(2000, 0), P(5000, 0) }),
        }, Contours);

        var r = Assert.Single(rows);
        Assert.Equal(1, r.CountsByMinutes[5]);
        Assert.Equal(2, r.CountsByMinutes[10]);
        Assert.Equal(3, r.CountsByMinutes[15]);
    }

    [Fact]
    public void Ista_tocka_iz_dvije_konfiguracije_iste_kategorije_broji_se_jednom()
    {
        var rows = CarReachCounter.Count(new[]
        {
            (1, (IEnumerable<Point>)new[] { P(100, 100) }),
            (1, (IEnumerable<Point>)new[] { P(100.3, 99.8) }),
            (2, (IEnumerable<Point>)new[] { P(100, 100) }),
        }, Contours);

        Assert.Equal(1, rows.Single(r => r.CategoryId == 1).CountsByMinutes[15]);
        Assert.Equal(1, rows.Single(r => r.CategoryId == 2).CountsByMinutes[15]);
    }

    [Fact]
    public void Kategorija_bez_ijedne_tocke_u_dosegu_ne_vraca_redak()
    {
        var rows = CarReachCounter.Count(new[] { (3, (IEnumerable<Point>)new[] { P(99999, 0) }) }, Contours);
        Assert.Empty(rows);
    }
}
