using System.Text.Json;
using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Data.Models;

/// <summary>
/// One imported project awaiting operator review. Deduplicated by
/// (SourceId, ExternalId); the importer never duplicates a row and never
/// silently overwrites an operator's review decision — see ReviewStatus.
///
/// Deliberately OUT of the location score and the report (TASK §0). Linking to
/// Categories / SemanticTags and surfacing in the report is phase D/E.
/// </summary>
public class PlannedProjectCandidate
{
    public long Id { get; set; }

    public long SourceId { get; set; }
    public PlannedProjectSource? Source { get; set; }

    /// <summary>Stable id from the source; together with SourceId it is the natural key.</summary>
    public string ExternalId { get; set; } = "";

    /// <summary>SHA-256 of the mapped content. Equal hash ⇒ unchanged ⇒ nothing else touched.</summary>
    public string ContentHash { get; set; } = "";

    public string Title { get; set; } = "";
    public string? Description { get; set; }

    /// <summary>Our category, resolved via the source CategoryMapping. Default 'planned-other'.</summary>
    public string CategoryKey { get; set; } = "planned-other";
    public string? RawCategory { get; set; }

    public string Status { get; set; } = "unknown";
    public string? RawStatus { get; set; }

    public string? LocationText { get; set; }

    public double? Lat { get; set; }
    public double? Lon { get; set; }

    /// <summary>Set directly from ArcGIS geometry, or derived from Lat/Lon by the DB trigger when absent.</summary>
    public Geometry? Geom4326 { get; set; }

    /// <summary>exact · street · area · district · unknown. 'unknown' when no geometry — never a centre fallback.</summary>
    public string LocationPrecision { get; set; } = "unknown";

    // Denormalised area membership, maintained by trg_plannedproject_candidate_areas.
    public long? SettlementId { get; set; }
    public long? OpcinaId { get; set; }

    public int? PlannedYear { get; set; }
    public decimal? EstimatedValueEur { get; set; }

    public string? SourceUrl { get; set; }
    /// <summary>date column in DB → DateTime?, never DateOnly? (skill backend).</summary>
    public DateTime? SourceDate { get; set; }

    /// <summary>The raw source record, kept verbatim for audit beside our interpretation.</summary>
    public JsonDocument? RawJson { get; set; }

    // ── Review state ──────────────────────────────────────────────────────────
    // novo | prihvaceno | odbijeno | ignorirano | promijenjeno.
    // 'promijenjeno' is set ONLY by the importer, ONLY when ContentHash changes
    // on an already-reviewed row — the decision is preserved but flagged.
    public string ReviewStatus { get; set; } = "novo";
    public string? ReviewedBy { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public string? ReviewNote { get; set; }

    /// <summary>NULL = use the category default; true/false = forced per project (TASK §9).</summary>
    public bool? IsNegativeOverride { get; set; }

    public DateTime FirstSeenAt { get; set; } = DateTime.UtcNow;
    public DateTime LastSeenAt { get; set; } = DateTime.UtcNow;
}

/// <summary>ReviewStatus values used across the queue and the importer.</summary>
public static class PlannedProjectReviewStatus
{
    public const string Novo = "novo";
    public const string Prihvaceno = "prihvaceno";
    public const string Odbijeno = "odbijeno";
    public const string Ignorirano = "ignorirano";
    public const string Promijenjeno = "promijenjeno";
}
