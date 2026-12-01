using NetTopologySuite.Geometries;

namespace Core.Models.Generic;
public class PolygonGenericConfigTypedModel
{
    public int Id { get; set; }
    public Geometry Geometry { get; set; } = null!;
    public List<string> ColumnValues { get; set; } = new List<string>();
    public string Type { get; set; } = null!;

    /// <summary>
    /// Koliki DIO TLOCRTA ZGRADE leži unutar ovog poligona (0–1), ili
    /// <c>null</c> kad tlocrt nije poslan (`BuildingGeometry`) pa se omjer nema
    /// s čime računati.
    ///
    /// ZAŠTO POSTOJI
    /// ─────────────
    /// Omjer se već računao u <c>PolygonContainsLocation</c> — samo se bacao
    /// nakon usporedbe s pragom. Bez njega je čitav lanac u pregledniku bio
    /// mrtav: `collapsePolygonInfoLayer` bira zonu s najvećim preklapanjem,
    /// a `formatMultiZoneSummary` ispisuje „60 % M1, 40 % Z1" za parcelu koja
    /// leži preko dvije namjene. Oboje je uvijek dobivalo `null`.
    ///
    /// NIJE ISTO ŠTO I <c>CoveragePercent</c>: ono je udio KRUGA ANALIZE koji
    /// sloj pokriva, ovo je udio ZGRADE unutar jednog poligona.
    /// </summary>
    public double? OverlapRatio { get; set; }
}

