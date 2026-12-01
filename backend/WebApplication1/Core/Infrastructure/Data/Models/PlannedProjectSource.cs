using System.Text.Json;

namespace Core.Infrastructure.Data.Models;

/// <summary>
/// One scraper source for planned-project candidates. Everything that varies
/// between cities and between ArcGIS services lives here as jsonb — field names,
/// category and status mappings, query parameters — so a new source is a row,
/// not a deploy (skill config-over-code; TASK §1).
/// </summary>
public class PlannedProjectSource
{
    public long Id { get; set; }

    public string Name { get; set; } = "";

    /// <summary>arcgis | html | manual. Only 'arcgis' is imported by the service today.</summary>
    public string SourceType { get; set; } = "arcgis";

    public string Url { get; set; } = "";

    /// <summary>Arbitrary query parameters merged onto the request URL (where, outFields, outSR, …).</summary>
    public JsonDocument? QueryParams { get; set; }

    /// <summary>Our field ← source field. e.g. { "ExternalId": "OBJECTID", "Title": "naziv" }.</summary>
    public Dictionary<string, string?>? FieldMapping { get; set; }

    /// <summary>Source category value → our CategoryKey. "*" is the fallback.</summary>
    public Dictionary<string, string?>? CategoryMapping { get; set; }

    /// <summary>Source status value → our Status. "*" is the fallback.</summary>
    public Dictionary<string, string?>? StatusMapping { get; set; }

    public string DefaultConfidence { get; set; } = "medium";

    public bool IsEnabled { get; set; } = true;

    public string? Notes { get; set; }

    // ── Report (phase D, information only — never the score) ─────────────────

    /// <summary>
    /// How far from the location (m) this source's ACCEPTED candidates enter
    /// the report block „Planirani gradski zahvati u blizini". Per source, not a
    /// constant: a kindergarten 2 km away means nothing to a buyer, a future
    /// road layer (phase F) reaches further. DB CHECK keeps it in 50–5000.
    /// </summary>
    public int ReportRadiusMeters { get; set; } = 1000;

    /// <summary>
    /// How the source is cited next to every report item, e.g. „Kapitalna
    /// ulaganja Grada Zagreba 2024.". NULL = <see cref="Name"/>, which is the
    /// operator's short label and does not say whose investments they are.
    /// </summary>
    public string? ReportCitation { get; set; }

    // Outcome of the last run, written by PlannedProjectImportService.
    public DateTime? LastRunAt { get; set; }
    public string? LastRunStatus { get; set; }   // ok | error | partial
    public string? LastRunMessage { get; set; }
    public int? LastRunFound { get; set; }
    public int? LastRunNew { get; set; }
    public int? LastRunChanged { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
