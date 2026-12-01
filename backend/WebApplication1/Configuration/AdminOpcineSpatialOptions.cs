namespace DreamDwell.Configuration;

/// <summary>
/// PostGIS tablica općina (Admin_opcine) za prostorni join s MarketPrices — ista logika kao naselja.
/// </summary>
public class AdminOpcineSpatialOptions
{
    public const string SectionName = "AdminOpcineSpatial";

    public string TableName { get; set; } = "Admin_opcine";

    public string IdColumn { get; set; } = "id";

    public string ZaLabeleColumn { get; set; } = "Za_labele";

    public string JmsImeColumn { get; set; } = "JMS_IME";

    /// <summary>Primarni naziv za prikaz (npr. Naziv).</summary>
    public string NameColumn { get; set; } = "Naziv";

    public string GeomColumn { get; set; } = "geom";
}
