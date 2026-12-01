namespace Core.Infrastructure.Data.Models;

public class MarketPrice
{
    public int Id { get; set; }

    public string PropertyType { get; set; } = "stan";

    public decimal PriceEur { get; set; }

    public decimal? AreaM2 { get; set; }

    public decimal? PricePerM2 { get; set; }

    public decimal? Rooms { get; set; }

    public int? Floor { get; set; }

    public bool IsNewBuild { get; set; }

    public DateOnly? ListingDate { get; set; }

    public double Latitude { get; set; }

    public double Longitude { get; set; }

    public string? Source { get; set; }

    public string? SourceUrl { get; set; }

    /// <summary>
    /// Raw location string from the listing ("Špansko, Stenjevec").
    /// The scraper always extracted this but used to discard it on insert;
    /// keeping it is what allows a bad coordinate to be re-derived later.
    /// </summary>
    public string? LocationText { get; set; }

    /// <summary>
    /// How trustworthy <see cref="Latitude"/>/<see cref="Longitude"/> are:
    /// exact · street · district · city · unknown.
    ///
    /// Only 'exact' and 'street' may enter per-area statistics. A district or
    /// city centroid stands in for an unknown address, and including those is
    /// what put 59.6 % of all listings inside a single Zagreb district.
    /// </summary>
    public string? GeocodePrecision { get; set; }

    /// <summary>Settlement containing this listing — maintained by the DB trigger.</summary>
    public long? SettlementId { get; set; }

    /// <summary>Općina / city district containing this listing — maintained by the DB trigger.</summary>
    public int? OpcinaId { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Geocode precision values and the subset that may be aggregated.</summary>
public static class GeocodePrecisionValues
{
    public const string Exact = "exact";
    public const string Street = "street";
    public const string District = "district";
    public const string City = "city";
    public const string Unknown = "unknown";

    /// <summary>
    /// Precisions accurate enough for per-area statistics and for plotting a
    /// listing on the map as if it were at that spot.
    /// </summary>
    public static readonly string[] Reliable = { Exact, Street };
}
