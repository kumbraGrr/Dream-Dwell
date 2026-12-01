namespace DreamDwell.Configuration;

/// <summary>
/// Jedno pravilo: točka u poligonu <see cref="AreaKey"/> iz "Admin_areas" → primarna zona za UI/hex_zone_ranks je <see cref="ZoneKey"/>.
/// Ako je <see cref="ZoneKey"/> prazan, koristi se <see cref="AreaKey"/>.
/// </summary>
public class PrimaryZoneDetectionRule
{
    public string AreaKey { get; set; } = "";
    public string? ZoneKey { get; set; }
}

/// <summary>
/// Konfiguracija prikaza i odabira zone za hex percentil (hex_zone_ranks + Admin_areas).
/// Svaki <see cref="PrimaryZoneDetectionRule.AreaKey"/> mora postojati u "Admin_areas".
/// <see cref="PrimaryZoneDetectionRule.ZoneKey"/> mora odgovarati zone_key u hex_zone_ranks (precompute).
/// </summary>
public class ZoneRankingOptions
{
    public const string SectionName = "ClientScoring:ZoneRanking";

    /// <summary>
    /// Red prioriteta: prva zona čiji poligon sadrži točku postaje primarna (najčešće najuža — grad prije županije).
    /// </summary>
    public List<PrimaryZoneDetectionRule> PrimaryDetectionOrder { get; set; } = new();

    /// <summary>
    /// Redoslijed pilula za svaku moguću primarnu zonu. Ključ "default" kada primarna nije navedena eksplicitno.
    /// Vrijednosti su lista zone_key (isti ključevi kao u hex_zone_ranks).
    /// </summary>
    public Dictionary<string, List<string>> PillOrderByPrimary { get; set; } = new();

    /// <summary>
    /// Ljudski čitljivi nazivi zona (override iz appsettings; može se nadopuniti iz Admin_areas.label).
    /// </summary>
    public Dictionary<string, string> ZoneLabels { get; set; } = new(StringComparer.Ordinal);

    /// <summary>
    /// area_key poligona za heatmap način „unutar grada” (rankScope=city_zagreb u API-ju).
    /// </summary>
    public string HeatmapRankCityAreaKey { get; set; } = "city_zagreb";
}
