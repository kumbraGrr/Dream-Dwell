using NetTopologySuite.Geometries;
using NetTopologySuite.Geometries.Prepared;

namespace Core.Geo;

/// <summary>
/// Broj sadržaja po kategoriji unutar izokrona automobila (5 / 10 / 15 min).
///
/// ZAŠTO POSTOJI
/// ─────────────
/// Tablica „Dostupnost automobilom (širi kontekst)" brojala je točke koje je
/// `get-points` dohvatio — a on dohvaća samo unutar 15 minuta HODA. Deset minuta
/// vožnje pokriva cijelu tu zonu, pa su stupci 10 i 15 min uvijek bili jednaki
/// pješačkom stupcu od 15 min (Korajca 37: „Dućani 140 · 140 · 111"). Brojka je
/// izgledala uvjerljivo, a nije mjerila ništa.
///
/// Ovdje se broji nad točkama dohvaćenima unutar izokrone auta od 15 min.
/// Šalju se samo brojevi — tisuće točaka pregledniku ne trebaju.
///
/// ISTA TOČKA SE BROJI JEDNOM PO KATEGORIJI: ključ je koordinata zaokružena
/// na metar (HTRS96), kao `pointGroupSummary` u pregledniku. Dvije
/// konfiguracije koje vrate istu trgovinu ne daju „2".
/// </summary>
public static class CarReachCounter
{
    public sealed record Row(int CategoryId, IReadOnlyDictionary<int, int> CountsByMinutes);

    /// <param name="pointsByCategory">točke (HTRS96) po Id-u kategorije</param>
    /// <param name="contoursByMinutes">izokrone (HTRS96) po minutama, npr. 5/10/15</param>
    public static List<Row> Count(
        IEnumerable<(int CategoryId, IEnumerable<Point> Points)> pointsByCategory,
        IReadOnlyDictionary<int, Geometry> contoursByMinutes)
    {
        var prepared = contoursByMinutes
            .Where(kv => kv.Value != null && !kv.Value.IsEmpty)
            .OrderBy(kv => kv.Key)
            .Select(kv => (Minutes: kv.Key, Geom: PreparedGeometryFactory.Prepare(kv.Value)))
            .ToList();

        var seenByCategory = new Dictionary<int, HashSet<(long, long)>>();
        var counts = new Dictionary<int, Dictionary<int, int>>();

        foreach (var (categoryId, points) in pointsByCategory)
        {
            if (!seenByCategory.TryGetValue(categoryId, out var seen))
            {
                seen = new HashSet<(long, long)>();
                seenByCategory[categoryId] = seen;
                counts[categoryId] = prepared.ToDictionary(p => p.Minutes, _ => 0);
            }

            foreach (var pt in points ?? Enumerable.Empty<Point>())
            {
                if (pt == null || pt.IsEmpty) continue;
                var key = ((long)Math.Round(pt.X), (long)Math.Round(pt.Y));
                if (!seen.Add(key)) continue;

                foreach (var (minutes, geom) in prepared)
                {
                    if (geom.Covers(pt)) counts[categoryId][minutes]++;
                }
            }
        }

        return counts
            .Where(kv => kv.Value.Values.Any(v => v > 0))
            .Select(kv => new Row(kv.Key, kv.Value))
            .ToList();
    }
}
