namespace DreamDwell.Configuration;

/// <summary>
/// PostGIS tablica naselja za prostorni join s MarketPrices (točka unutar poligona).
/// Prilagodite nazive ako vaša tablica/stupci drugačije zovu.
/// </summary>
public class SettlementsSpatialOptions
{
    public const string SectionName = "SettlementsSpatial";

    /// <summary>PostgreSQL ime tablice (npr. Settlements).</summary>
    public string TableName { get; set; } = "Settlements";

    public string IdColumn { get; set; } = "id";

    /// <summary>Stupac s nazivom naselja (npr. IME u vašoj tablici Settlements).</summary>
    public string NameColumn { get; set; } = "IME";

    /// <summary>Opcionalno: stupac vrste (npr. TYPE) — trenutačno se ne koristi u agregaciji.</summary>
    public string? TypeColumn { get; set; } = "TYPE";

    public string GeomColumn { get; set; } = "geom";
}
