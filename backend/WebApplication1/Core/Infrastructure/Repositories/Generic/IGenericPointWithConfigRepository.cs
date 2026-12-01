using Core.Models.Generic;

namespace Core.Infrastructure.Repositories.Generic;
public interface IGenericPointWithConfigRepository
{
    Task<List<PointGenericConfigModel>> GetWithinPolygon(string query, string polygonWkt);
    Task<List<PointGenericConfigTypedModel>> GetTypedWithinPolygon(string query, string polygonWkt, string typeField);
    Task<List<PolygonGenericConfigTypedModel>> GetTypedPolygonsWithinPolygon(string query, string polygonWkt, string typeField);
    Task<List<PointGenericGroupedModel>> GetGroupedWithinPolygon(string query, string polygonWkt);
    
    // POI Data Management Methods
    Task<List<object>> GetRawData(string query);

    /// <summary>
    /// Kao <see cref="GetRawData(string)"/>, ali s PARAMETRIMA.
    ///
    /// Postoji jer filtar POI vizualizatora prima korisnikov unos. Bez
    /// parametara bi se ta vrijednost morala ulijepiti u upit, a to je
    /// injekcija — naziv tablice je prosao <c>IsValidTableName</c>, tekst
    /// pretrage nije prosao nista.
    /// </summary>
    Task<List<object>> GetRawData(string query, Dictionary<string, object?> parameters);
    Task<List<object>> GetRawDataWithinPolygon(string query, string polygonWkt);
    Task<bool> ExecuteRawQuery(string query, object? parameters = null);
    Task<object?> ExecuteRawQueryWithResult(string query, Dictionary<string, object?> parameters);
}
