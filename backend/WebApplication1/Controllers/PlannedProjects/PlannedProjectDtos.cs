using System.Text.Json;

namespace DreamDwell.Controllers.PlannedProjects;

// DTOs for the planned-project Manager API. Kept separate from the entities so
// the wire shape is explicit and the entities never leak EF navigation state.

public class PlannedProjectSourceDto
{
    public long Id { get; set; }
    public string Name { get; set; } = "";
    public string SourceType { get; set; } = "arcgis";
    public string Url { get; set; } = "";
    public JsonDocument? QueryParams { get; set; }
    public Dictionary<string, string?>? FieldMapping { get; set; }
    public Dictionary<string, string?>? CategoryMapping { get; set; }
    public Dictionary<string, string?>? StatusMapping { get; set; }
    public string DefaultConfidence { get; set; } = "medium";
    public bool IsEnabled { get; set; } = true;
    public string? Notes { get; set; }

    /// <summary>Do koje udaljenosti (m) prihvaćeni kandidati ulaze u izvještaj (faza D).</summary>
    public int ReportRadiusMeters { get; set; } = 1000;
    /// <summary>Navod izvora uz stavku u izvještaju; null = Name.</summary>
    public string? ReportCitation { get; set; }

    public DateTime? LastRunAt { get; set; }
    public string? LastRunStatus { get; set; }
    public string? LastRunMessage { get; set; }
    public int? LastRunFound { get; set; }
    public int? LastRunNew { get; set; }
    public int? LastRunChanged { get; set; }

    public int CandidateCount { get; set; }

    /// <summary>RawCategory values produced by this source that are NOT in its
    /// CategoryMapping — they silently fall through to 'planned-other'. The
    /// Manager warns on these so an operator knows to extend the mapping.</summary>
    public List<string> UnmappedCategories { get; set; } = new();

    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public class PlannedProjectSourceUpsertDto
{
    public string Name { get; set; } = "";
    public string SourceType { get; set; } = "arcgis";
    public string Url { get; set; } = "";
    public JsonDocument? QueryParams { get; set; }
    public Dictionary<string, string?>? FieldMapping { get; set; }
    public Dictionary<string, string?>? CategoryMapping { get; set; }
    public Dictionary<string, string?>? StatusMapping { get; set; }
    public string DefaultConfidence { get; set; } = "medium";
    public bool IsEnabled { get; set; } = true;
    public string? Notes { get; set; }

    /// <summary>null = ne mijenjaj (stari klijent koji polje ne šalje ne smije
    /// tiho vratiti radijus na zadani). Granice: <see cref="DreamDwell.Services.PlannedProjects.PlannedProjectReport"/>.</summary>
    public int? ReportRadiusMeters { get; set; }
    /// <summary>null = ne mijenjaj; prazan tekst = obriši (izvještaj tada piše Name).</summary>
    public string? ReportCitation { get; set; }
}

public class PlannedProjectCandidateListDto
{
    public long Id { get; set; }
    public long SourceId { get; set; }
    public string? SourceName { get; set; }
    public string ExternalId { get; set; } = "";
    public string Title { get; set; } = "";
    public string CategoryKey { get; set; } = "planned-other";
    public string? RawCategory { get; set; }
    public string Status { get; set; } = "unknown";
    public string? RawStatus { get; set; }
    public string? LocationText { get; set; }
    public double? Lat { get; set; }
    public double? Lon { get; set; }
    /// <summary>True when the candidate has geometry and may appear on the map.</summary>
    public bool HasGeometry { get; set; }
    public string LocationPrecision { get; set; } = "unknown";
    public int? PlannedYear { get; set; }
    public decimal? EstimatedValueEur { get; set; }
    public string? SourceUrl { get; set; }
    public string ReviewStatus { get; set; } = "novo";
    public DateTime FirstSeenAt { get; set; }
    public DateTime LastSeenAt { get; set; }
}

public class PlannedProjectCandidateDetailDto : PlannedProjectCandidateListDto
{
    public string? Description { get; set; }
    public string? ReviewedBy { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public string? ReviewNote { get; set; }
    public bool? IsNegativeOverride { get; set; }
    public long? SettlementId { get; set; }
    public long? OpcinaId { get; set; }
    public DateTime? SourceDate { get; set; }
    public string? ContentHash { get; set; }
    /// <summary>The raw source record, for audit beside our interpretation.</summary>
    public JsonDocument? RawJson { get; set; }
}

public class CandidateUpdateDto
{
    public string? Title { get; set; }
    public string? CategoryKey { get; set; }
    public string? Status { get; set; }
    public bool? IsNegativeOverride { get; set; }
    public string? LocationText { get; set; }
    public double? Lat { get; set; }
    public double? Lon { get; set; }
}

public class CandidateReviewDto
{
    public string ReviewStatus { get; set; } = "";
    public string? Note { get; set; }
}

public class BulkReviewDto
{
    public long[] Ids { get; set; } = Array.Empty<long>();
    public string ReviewStatus { get; set; } = "";
    public string? Note { get; set; }
}

public class CandidateSummaryDto
{
    public Dictionary<string, int> ByStatus { get; set; } = new();
    public List<SourceSummaryRow> BySource { get; set; } = new();
}

public class SourceSummaryRow
{
    public long SourceId { get; set; }
    public string Name { get; set; } = "";
    public int Total { get; set; }
    public Dictionary<string, int> ByStatus { get; set; } = new();
}

public class ImportRunResultDto
{
    public string Status { get; set; } = "";
    public string? Message { get; set; }
    public int Found { get; set; }
    public int New { get; set; }
    public int Changed { get; set; }
    public int Skipped { get; set; }
}

/// <summary>
/// Jedan PRIHVAĆENI planirani zahvat u blizini lokacije — ulaz u blok izvještaja
/// „Planirani gradski zahvati u blizini" (faza D, informativno, bez ocjene).
///
/// Rečenicu NE sastavlja backend: tekst koji čitatelj vidi slaže model
/// izvještaja (`utils/plannedProjects.js`), jedan za Word, PDF i web.
/// </summary>
public class PlannedProjectNearbyDto
{
    public long Id { get; set; }
    public string Title { get; set; } = "";
    /// <summary>Opis iz izvora — za kapitalna ulaganja to je faza („izrada projektne dokumentacije, građenje").</summary>
    public string? Description { get; set; }
    public string CategoryKey { get; set; } = "planned-other";
    /// <summary>Naš status iz StatusMapping; „unknown" kad izvor fazu nosi u opisu.</summary>
    public string Status { get; set; } = "unknown";
    public string? RawStatus { get; set; }
    public int? PlannedYear { get; set; }
    public string? LocationText { get; set; }

    /// <summary>Najkraća udaljenost od lokacije do geometrije zahvata (točka, linija ili poligon), u metrima.</summary>
    public double DistanceM { get; set; }
    /// <summary>Smjer od lokacije prema najbližoj točki zahvata, 0–360° od sjevera u smjeru kazaljke. null = zahvat je na samoj lokaciji.</summary>
    public double? BearingDeg { get; set; }

    public long SourceId { get; set; }
    public string SourceName { get; set; } = "";
    /// <summary>ReportCitation izvora, ili Name kad navod nije upisan.</summary>
    public string SourceCitation { get; set; } = "";
    public string? SourceUrl { get; set; }
    /// <summary>Kad je zapis zadnji put viđen u izvoru — godina ide uz navod kad ga izvor sam ne nosi.</summary>
    public DateTime LastSeenAt { get; set; }
    public DateTime? ReviewedAt { get; set; }
}
