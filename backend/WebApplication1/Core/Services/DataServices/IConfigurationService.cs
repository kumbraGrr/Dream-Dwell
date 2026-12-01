using Core.Geo;
using Core.Infrastructure.Data.Models;
using Core.Models.Generic;
using System.Threading.Tasks;

namespace Core.Services.DataServices;
public interface IConfigurationService
{
    Task<bool> Add();
    Task<bool> Update();
    Task<bool> Delete();
    Task<bool> Get();

    Task<List<ConfigurationModel>> GetAllTyped();

    Task<List<ConfigurationModel>> GetAllTypedPoints();

    Task<List<ConfigurationModel>> GetAllTypedPolygonPoints();

    Task<List<ConfigurationModel>> GetAllTypedLines();

    Task<List<ConfigurationModel>> GetAllTypedAreas();

    Task<ConfigurationModel?> GetTypedById(int id);

    Task<ConfigurationModel> CreateTyped(ConfigurationModel config);

    Task<ConfigurationModel?> UpdateTyped(int id, ConfigurationModel config);

    Task<bool> DeleteTyped(int id);

    string BuildQuery(string tableName, List<string> columnNames);

    string BuildPolygonToPointQuery(string tableName, List<string> columnNames, string typeColumn);

    string BuildTypedQuery(string tableName, List<string> columnNames, string typeColumn);

    string BuildPolygonQuery(string tableName, List<string> columnNames, string typeColumn);

    Task<List<PointGenericConfigModel>> GetWithingPolygon(string wktPolygon, string query);

    Task<List<PointGenericConfigTypedModel>> GetTypedWithinPolygon(string polygonWkt, string query, string typeField);

    Task<List<PolygonGenericConfigTypedModel>> GetTypedPolygonsWithinPolygon(string polygonWkt, string query, string typeField);

    string BuildGroupedQuery(string tableName, List<string> columnNames);

    Task<List<PointGenericGroupedModel>> GetGroupedWithinPolygon(string polygonWkt, string query);

    Task<string> GetPolygonWkt(CoordinateModel coordinate, string costing, int time);

    // POI Data Management Methods
    /// <summary>
    /// Stranica POI tablice, filtrirana U BAZI.
    ///
    /// Filtar je dosad zivio samo u pregledniku, nad vec dohvacenom stranicom
    /// od 2000 redaka — pa je nad tablicom od nekoliko stotina tisuca redaka
    /// nalazio samo ono sto je slucajno palo na tu stranicu.
    /// </summary>
    Task<List<object>> GetPoiData(string tableName, int limit = 100, int offset = 0,
        string? fclass = null, string? search = null, bool? validated = null);

    /// <summary>Broj redaka koji odgovaraju istom filtru — za stvarnu paginaciju.</summary>
    Task<int> CountPoiData(string tableName, string? fclass = null, string? search = null,
        bool? validated = null);
    Task<List<object>> GetPoiDataWithinPolygon(string tableName, string polygonWkt);
    Task<bool> DeletePoiRecord(string tableName, int id);
    Task<object?> UpdatePoiRecord(string tableName, int id, Dictionary<string, object> recordData);
    Task<List<string>> GetAvailableTables();
    Task<HashSet<string>> GetExistingTableNames();
    Task<HashSet<string>> GetTableColumns(string tableName);
    Task<List<object>> GetRawData(string query);
    Task<bool> ExecuteRawQuery(string query);

    // Icon and Category management
    Task<List<Icons>> GetAllIcons();
    Task<List<Categories>> GetAllCategories();

    // Category CRUD
    Task<Categories> CreateCategory(Categories category);
    Task<Categories?> UpdateCategory(int id, Categories category);
    Task<bool> DeleteCategory(int id);

    // Icon CRUD
    Task<Icons> CreateIcon(Icons icon);
    Task<Icons?> UpdateIcon(int id, Icons icon);
    Task<bool> DeleteIcon(int id);

    // Enhanced query building with TypeColumn filtering
    string BuildTypedQueryWithFiltering(string tableName, List<string> columnNames, string typeColumn, List<string> typeValues);

}
