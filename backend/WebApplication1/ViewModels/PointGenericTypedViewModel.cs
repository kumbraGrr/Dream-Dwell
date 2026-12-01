using Core.Models.Generic;
using System.Text.Json.Serialization;

namespace DreamDwell.ViewModels;

public class PointGenericTypedViewModel
{
    [JsonPropertyName("tableName")]
    public string TableName { get; set; } = null!;

    [JsonPropertyName("columnNames")]
    public List<string> ColumnNames { get; set; } = null!;

    [JsonPropertyName("pointGenericModel")]
    public List<PointGenericConfigTypedModel> PointGenericModel { get; set; } = null!;

    [JsonPropertyName("image")]
    public string Image { get; set; } = null!;

    [JsonPropertyName("categoryId")]
    public int? CategoryId { get; set; }

    [JsonPropertyName("categoryName")]
    public string CategoryName { get; set; } = null!;

    /// <summary>
    /// Semantičke oznake kategorije (`education`, `green`, `transport`…).
    ///
    /// Kupčeva stranica ih treba da SWOT, profili korisnika i „za koga je ova
    /// lokacija" prepoznaju kategorije jednako kao interni alat. Bez njih bi
    /// pala na podudaranje po hrvatskim NAZIVIMA kategorija, pa bi isti stan
    /// dobio drukčiji zaključak nego u prodanom izvještaju — tiho, jer bi
    /// tekst i dalje izgledao suvislo.
    ///
    /// Interni alat ih dohvaća s Manager endpointa; kupac do njega ne smije.
    /// </summary>
    [JsonPropertyName("semanticTags")]
    public string[]? SemanticTags { get; set; }

    /// <summary>Per-configuration display title from <see cref="ConfigurationModel.UserFriendlyName"/>.</summary>
    [JsonPropertyName("userFriendlyName")]
    public string? UserFriendlyName { get; set; }
    
    [JsonPropertyName("iconId")]
    public int? IconId { get; set; }

    [JsonPropertyName("showToClient")]
    public bool ShowToClient { get; set; }

    /// <summary>When false, omit this layer from aggregate POI count displays; map/coverage data still apply.</summary>
    [JsonPropertyName("includeInTotals")]
    public bool IncludeInTotals { get; set; } = true;

    /// <summary>When true, this layer's data is displayed but not included in location scoring.</summary>
    [JsonPropertyName("isInformationOnly")]
    public bool IsInformationOnly { get; set; } = false;

    [JsonPropertyName("containsSearchedLocation")]
    public bool ContainsSearchedLocation { get; set; }

    [JsonPropertyName("locationNote")]
    public string? LocationNote { get; set; }
}
