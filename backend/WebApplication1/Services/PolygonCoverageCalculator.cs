using NetTopologySuite.Geometries;
using NetTopologySuite.Operation.Union;

namespace DreamDwell.Services;

/// <summary>
/// Udio kruga (<c>AnalysisRadiusMeters</c>) koji pokrivaju poligoni sloja —
/// „Pokrivenost prostora u radijusu od 500 m parkovima i drvećem".
///
/// ZAŠTO NE ITERATIVNA UNIJA
/// ─────────────────────────
/// Prije je <c>GetPolygons</c> spajao poligone jedan po jedan
/// (<c>union = union.Union(geom)</c>) nad CIJELIM poligonima i tek onda rezao
/// krugom. Šume oko Gospodske 32 su 189 poligona sa 154 tisuće vrhova, većinom
/// daleko izvan kruga od 500 m; svako sljedeće spajanje radi nad sve većom
/// geometrijom, pa je cijeli <c>get-polygons</c> trajao preko 60 s i nginx ga je
/// prekidao — izvještaj je ostajao bez zona i zelenila.
///
/// Sada: svaki poligon se PRVO izreže krugom, pa se izrezani komadi spoje
/// jednom kaskadnom unijom. Rezultat je isti — površina(K ∩ ⋃Pᵢ) =
/// površina(⋃(Pᵢ ∩ K)) — ali radi nad nekoliko stotina vrhova umjesto nad
/// stotinama tisuća.
/// </summary>
public static class PolygonCoverageCalculator
{
    /// <returns>Postotak 0–100 zaokružen na dvije decimale; 0 kad ništa ne siječe krug.</returns>
    public static double Percent(Polygon circle, IEnumerable<Geometry?> polygons)
    {
        if (circle.IsEmpty || circle.Area <= 0) return 0.0;

        var clipped = new List<Geometry>();
        foreach (var g in polygons)
        {
            if (g == null || g.IsEmpty) continue;
            if (!g.EnvelopeInternal.Intersects(circle.EnvelopeInternal)) continue;
            if (!g.Intersects(circle)) continue;
            var piece = g.Intersection(circle);
            if (!piece.IsEmpty && piece.Area > 0) clipped.Add(piece);
        }
        if (clipped.Count == 0) return 0.0;

        var covered = UnaryUnionOp.Union(clipped).Area;
        return Math.Round(covered / circle.Area * 100.0, 2);
    }
}
