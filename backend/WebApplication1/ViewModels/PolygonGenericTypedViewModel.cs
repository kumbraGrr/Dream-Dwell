using Core.Models.Generic;
using System.Text.Json.Serialization;

namespace DreamDwell.ViewModels;

public class PolygonGenericTypedViewModel
{
    [JsonPropertyName("tableName")]
    public string TableName { get; set; } = null!;

    /// <summary>Human labels from Configuration.ColumnDisplayNames (same order as polygon columnValues).</summary>
    [JsonPropertyName("columnNames")]
    public List<string> ColumnNames { get; set; } = null!;

    /// <summary>Same as columnNames; prefer this on the client for clarity.</summary>
    [JsonPropertyName("columnDisplayNames")]
    public List<string>? ColumnDisplayNames { get; set; }

    [JsonPropertyName("polygonGenericModel")]
    public List<PolygonGenericConfigTypedModel> PolygonGenericModel { get; set; } = null!;

    [JsonPropertyName("image")]
    public string Image { get; set; } = null!;

    [JsonPropertyName("categoryId")]
    public int? CategoryId { get; set; }

    [JsonPropertyName("categoryName")]
    public string CategoryName { get; set; } = null!;

    /// <summary>
    /// Semantičke oznake kategorije. Isti razlog kao kod točaka: bez njih
    /// kupčev SWOT i „za koga je ova lokacija" prepoznaju kategorije po
    /// hrvatskim NAZIVIMA umjesto po oznakama, pa se zaključak tiho razilazi s
    /// prodanim izvještajem. Poligoni nose zelenilo i šume, koje SWOT koristi.
    /// </summary>
    [JsonPropertyName("semanticTags")]
    public string[]? SemanticTags { get; set; }

    /// <summary>Per-configuration display title from <see cref="ConfigurationModel.UserFriendlyName"/>.</summary>
    [JsonPropertyName("userFriendlyName")]
    public string? UserFriendlyName { get; set; }
    
    [JsonPropertyName("iconId")]
    public int? IconId { get; set; }
    
    [JsonPropertyName("color")]
    public string? Color { get; set; }

    /// <summary>When AnalysisRadiusMeters is set on the config, this is the coverage % (0–100) within that radius.</summary>
    [JsonPropertyName("coveragePercent")]
    public double? CoveragePercent { get; set; }

    /// <summary>Radius in meters used for coverage analysis; only set when coveragePercent is present.</summary>
    [JsonPropertyName("analysisRadiusMeters")]
    public int? AnalysisRadiusMeters { get; set; }

    /// <summary>When true, only polygons that contain the searched location are returned; scoring should count only those.</summary>
    [JsonPropertyName("onlyCountWhenContainsLocation")]
    public bool OnlyCountWhenContainsLocation { get; set; }

    [JsonPropertyName("showToClient")]
    public bool ShowToClient { get; set; }

    /// <summary>When false, omit this layer from aggregate polygon count displays; coverage and map layers still apply.</summary>
    [JsonPropertyName("includeInTotals")]
    public bool IncludeInTotals { get; set; } = true;

    /// <summary>When true, this layer's data is displayed but not included in location scoring.</summary>
    [JsonPropertyName("isInformationOnly")]
    public bool IsInformationOnly { get; set; } = false;

    [JsonPropertyName("containsSearchedLocation")]
    public bool ContainsSearchedLocation { get; set; }

    /// <summary>When true, the report keeps ALL containing polygons instead of collapsing to one.</summary>
    [JsonPropertyName("allowMultipleContaining")]
    public bool AllowMultipleContaining { get; set; }

    [JsonPropertyName("locationNote")]
    public string? LocationNote { get; set; }
}

