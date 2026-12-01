namespace Core.Infrastructure.Data.Models;
public class ConfigurationModel
{
    public int Id { get; set; }
    public string TableName { get; set; } = null!;

    /// <summary>Optional label for Details / map (per configuration row), e.g. Croatian display name for the layer.</summary>
    public string? UserFriendlyName { get; set; }

    public string? TypeColumn { get; set; }
    public List<string> ColumnNames { get; set; } = null!;
    public List<string> ColumnDisplayNames { get; set; } = null!;
    public string GeomType { get; set; } = null!;

    public List<string>? TypeValues { get; set; }
    public int? IconId { get; set; }
    public Icons? Icon { get; set; }
    public int? CategoryId { get; set; }
    public Categories? Category { get; set; }
    public string? Color { get; set; } // Color for polygon configurations (hex format, e.g., #FF5733)
    /// <summary>When true, this configuration's data is included in get-points/get-polygons for the client map.</summary>
    public bool ShowToClient { get; set; } = true;

    /// <summary>
    /// When false, clients should not add this layer's POI/polygon counts to summary totals,
    /// while still using returned data for map display and for coverage (see AnalysisRadiusMeters).
    /// </summary>
    public bool IncludeInTotals { get; set; } = true;

    /// <summary>
    /// When true, this configuration's data is shown to the user (map, list, coverage) but
    /// does NOT contribute to the location score. The Location Score calculation skips items
    /// originating from an information-only configuration entirely.
    /// </summary>
    public bool IsInformationOnly { get; set; } = false;

    /// <summary>When true (Polygon only), include only polygons that contain the searched location point. Null in DB is treated as false.</summary>
    public bool? OnlyCountWhenContainsLocation { get; set; }

    /// <summary>When set (Polygon only), analysis uses a circle of this radius in meters around the location; coverage percent is computed within this circle. Null = use default isochrone.</summary>
    public int? AnalysisRadiusMeters { get; set; }

    /// <summary>Optional informational note shown when searched location is inside at least one polygon from this configuration.</summary>
    public string? NoteWhenContainsLocation { get; set; }

    /// <summary>Optional informational note shown when searched location is not inside polygons from this configuration.</summary>
    public string? NoteWhenNotContainsLocation { get; set; }

    /// <summary>
    /// When true (Polygon only), the report keeps ALL polygons from this configuration that
    /// contain the searched location instead of collapsing to one. Use for layers where a
    /// building footprint can legitimately straddle multiple zones (e.g. koristenje_povrsina).
    /// Default false = non-overlapping layer (e.g. planirana_namjena) → collapse to one polygon.
    /// </summary>
    public bool AllowMultipleContaining { get; set; } = false;

    /// <summary>
    /// When set, this configuration is the authoritative source for these fclass/type values.
    /// Any other configuration that would return points with these type values will have
    /// those points suppressed from the response. Use on dedicated-table configurations
    /// (e.g. ElementarySchool) to prevent generic POI tables (e.g. POI_point) from
    /// returning duplicate data for the same amenity type.
    /// </summary>
    public List<string>? OverridesGenericFclasses { get; set; }
}
