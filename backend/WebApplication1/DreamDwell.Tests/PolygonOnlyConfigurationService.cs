using Core.Geo;
using Core.Infrastructure.Data.Models;
using Core.Models.Generic;
using Core.Services.DataServices;
using NetTopologySuite.Geometries;

namespace DreamDwell.Tests;

/// <summary>
/// IConfigurationService s TOČNO jednim poligonskim slojem i nijednom točkom —
/// taman koliko <see cref="DreamDwell.Services.Customer.CustomerScoreService"/>
/// treba da sastavi ulaz. Sve ostalo baca, da se novi poziv iz sastavljača vidi
/// odmah umjesto da tiho vrati prazno.
/// </summary>
internal sealed class PolygonOnlyConfigurationService(Polygon zone, Polygon[]? more = null) : IConfigurationService
{
    private const string ZoneTable = "Zone_layer";

    public Task<List<Categories>> GetAllCategories() => Task.FromResult(new List<Categories>
    {
        new() { Id = 7, Name = "Zona", DefaultWeight = 5 },
    });

    public Task<List<ConfigurationModel>> GetAllTypedPoints() =>
        Task.FromResult(new List<ConfigurationModel>());

    public Task<List<ConfigurationModel>> GetAllTypedAreas() => Task.FromResult(new List<ConfigurationModel>
    {
        new()
        {
            Id = 1,
            TableName = ZoneTable,
            ColumnNames = new List<string> { "naziv" },
            ColumnDisplayNames = new List<string> { "Naziv" },
            GeomType = "polygon",
            CategoryId = 7,
            IncludeInTotals = true,
            IsInformationOnly = false,
            // Bez ovoga bi zona ušla u ocjenu i kad ne sadrži lokaciju, pa se
            // razlika točka/tlocrt ne bi vidjela na `ContainsLocation`.
            OnlyCountWhenContainsLocation = false,
        },
    });

    public Task<List<PolygonGenericConfigTypedModel>> GetTypedPolygonsWithinPolygon(
        string polygonWkt, string query, string typeField) =>
        Task.FromResult(new[] { zone }.Concat(more ?? Array.Empty<Polygon>())
            .Select((g, i) => new PolygonGenericConfigTypedModel
            {
                Id = i + 1, Geometry = g, Type = "stambena", ColumnValues = new List<string> { $"Zona {i + 1}" },
            })
            .ToList());

    public string BuildPolygonQuery(string tableName, List<string> columnNames, string typeColumn) => "select 1";

    // 15-minutna izokrona — sadržaj nije bitan, stub poligona ionako ne filtrira.
    public Task<string> GetPolygonWkt(CoordinateModel coordinate, string costing, int time) =>
        Task.FromResult("POLYGON((0 0, 10000 0, 10000 10000, 0 10000, 0 0))");

    public Task<HashSet<string>> GetExistingTableNames() =>
        Task.FromResult(new HashSet<string> { ZoneTable });

    public Task<bool> Add() => throw new NotSupportedException();
    public Task<bool> Update() => throw new NotSupportedException();
    public Task<bool> Delete() => throw new NotSupportedException();
    public Task<bool> Get() => throw new NotSupportedException();
    public Task<List<ConfigurationModel>> GetAllTyped() => throw new NotSupportedException();
    public Task<List<ConfigurationModel>> GetAllTypedPolygonPoints() => throw new NotSupportedException();
    public Task<List<ConfigurationModel>> GetAllTypedLines() => throw new NotSupportedException();
    public Task<ConfigurationModel?> GetTypedById(int id) => throw new NotSupportedException();
    public Task<ConfigurationModel> CreateTyped(ConfigurationModel config) => throw new NotSupportedException();
    public Task<ConfigurationModel?> UpdateTyped(int id, ConfigurationModel config) => throw new NotSupportedException();
    public Task<bool> DeleteTyped(int id) => throw new NotSupportedException();
    public string BuildQuery(string tableName, List<string> columnNames) => throw new NotSupportedException();
    public string BuildPolygonToPointQuery(string tableName, List<string> columnNames, string typeColumn) => throw new NotSupportedException();
    public string BuildTypedQuery(string tableName, List<string> columnNames, string typeColumn) => throw new NotSupportedException();
    public Task<List<PointGenericConfigModel>> GetWithingPolygon(string wktPolygon, string query) => throw new NotSupportedException();
    public Task<List<PointGenericConfigTypedModel>> GetTypedWithinPolygon(string polygonWkt, string query, string typeField) => throw new NotSupportedException();
    public string BuildGroupedQuery(string tableName, List<string> columnNames) => throw new NotSupportedException();
    public Task<List<PointGenericGroupedModel>> GetGroupedWithinPolygon(string polygonWkt, string query) => throw new NotSupportedException();
    public Task<List<object>> GetPoiData(string tableName, int limit = 100, int offset = 0,
        string? fclass = null, string? search = null, bool? validated = null) => throw new NotSupportedException();
    public Task<int> CountPoiData(string tableName, string? fclass = null, string? search = null,
        bool? validated = null) => throw new NotSupportedException();
    public Task<List<object>> GetPoiDataWithinPolygon(string tableName, string polygonWkt) => throw new NotSupportedException();
    public Task<bool> DeletePoiRecord(string tableName, int id) => throw new NotSupportedException();
    public Task<object?> UpdatePoiRecord(string tableName, int id, Dictionary<string, object> recordData) => throw new NotSupportedException();
    public Task<List<string>> GetAvailableTables() => throw new NotSupportedException();
    public Task<HashSet<string>> GetTableColumns(string tableName) => throw new NotSupportedException();
    public Task<List<object>> GetRawData(string query) => throw new NotSupportedException();
    public Task<bool> ExecuteRawQuery(string query) => throw new NotSupportedException();
    public Task<List<Icons>> GetAllIcons() => throw new NotSupportedException();
    public Task<Categories> CreateCategory(Categories category) => throw new NotSupportedException();
    public Task<Categories?> UpdateCategory(int id, Categories category) => throw new NotSupportedException();
    public Task<bool> DeleteCategory(int id) => throw new NotSupportedException();
    public Task<Icons> CreateIcon(Icons icon) => throw new NotSupportedException();
    public Task<Icons?> UpdateIcon(int id, Icons icon) => throw new NotSupportedException();
    public Task<bool> DeleteIcon(int id) => throw new NotSupportedException();
    public string BuildTypedQueryWithFiltering(string tableName, List<string> columnNames, string typeColumn, List<string> typeValues) => throw new NotSupportedException();
}
