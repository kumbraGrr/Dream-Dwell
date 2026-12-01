using Core.Infrastructure.Repositories.Generic;
using Core.Models.Generic;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO;
using Npgsql;
using System.Data;
using System.Globalization;

namespace Infrastructure.Data.Repositories;

public class GenericPointWithConfigRepository : IGenericPointWithConfigRepository
{
    protected readonly DreamDwellContext _context;

    public GenericPointWithConfigRepository(
        DreamDwellContext context)
    {
        _context = context;
    }

    private static string ConvertTypeValue(object? rawValue)
    {
        if (rawValue == null || rawValue is DBNull)
            return "";

        if (rawValue is bool b)
            return b ? "true" : "false";

        return Convert.ToString(rawValue, CultureInfo.InvariantCulture)?.Trim() ?? "";
    }

    public async Task<List<PointGenericConfigTypedModel>> GetTypedWithinPolygon(string query, string polygonWkt, string typeField)
    {
        // Use Npgsql to execute the raw SQL query
        var results = new List<PointGenericConfigTypedModel>();

        using (var command = _context.Database.GetDbConnection().CreateCommand())
        {
            command.CommandText = query;
            command.CommandType = CommandType.Text;
            command.Parameters.Add(new NpgsqlParameter("@p0", polygonWkt));

            _context.Database.OpenConnection();
            try
            {
                using (var reader = command.ExecuteReader())
                {
                    var geometryReader = new WKTReader();
                    while (reader.Read())
                    {
                        // SQL returns ST_AsText(geom) — plain WKT, NO SRID. Without
                        // restoring it, downstream NTS operations (Contains, Distance,
                        // Intersects) silently misbehave because the searched point
                        // is in HTRS96 (3765) but Geometry.SRID stays 0.
                        var pointGeom = geometryReader.Read(reader.GetString(reader.GetOrdinal("geom"))) as Point;
                        if (pointGeom != null) pointGeom.SRID = 3765;
                        var result = new PointGenericConfigTypedModel
                        {
                            Geometry = pointGeom!,
                            Type = string.IsNullOrWhiteSpace(typeField)
                                ? ""
                                : ConvertTypeValue(reader.GetValue(reader.GetOrdinal(typeField)))
                        };

                        // Add additional columns dynamically
                        var stringColumns = new List<string>();
                        for (int i = 0; i < reader.FieldCount; i++)
                        {
                            string columnName = reader.GetName(i);
                            if (columnName != "id" && columnName != "geom" && columnName != $"{typeField}")
                            {
                                var value = reader.IsDBNull(i) ? null : reader.GetValue(i).ToString();
                                stringColumns.Add(value!);
                            }
                        }
                        result.ColumnValues = stringColumns;

                        results.Add(result);
                    }
                }
            }
            finally
            {
                _context.Database.CloseConnection();
            }
        }

        return results;
    }

    public async Task<List<PointGenericConfigModel>> GetWithinPolygon(string query, string polygonWkt)
    {
        // Use Npgsql to execute the raw SQL query
        var results = new List<PointGenericConfigModel>();

        using (var command = _context.Database.GetDbConnection().CreateCommand())
        {
            command.CommandText = query;
            command.CommandType = CommandType.Text;
            command.Parameters.Add(new NpgsqlParameter("@p0", polygonWkt));

            _context.Database.OpenConnection();
            try
            {
                using (var reader = command.ExecuteReader())
                {
                    var geometryReader = new WKTReader();
                    while (reader.Read())
                    {
                        // ST_AsText() drops SRID; restore HTRS96 explicitly. See note
                        // on the typed variant above for why this matters.
                        var pointGeom = geometryReader.Read(reader.GetString(reader.GetOrdinal("geom"))) as Point;
                        if (pointGeom != null) pointGeom.SRID = 3765;
                        var result = new PointGenericConfigModel
                        {
                            Geometry = pointGeom!
                        };

                        // Add additional columns dynamically
                        var stringColumns = new List<string>();
                        for (int i = 0; i < reader.FieldCount; i++)
                        {
                            string columnName = reader.GetName(i);
                            if (columnName != "id" && columnName != "geom")
                            {
                                var value = reader.IsDBNull(i) ? null : reader.GetValue(i).ToString();
                                stringColumns.Add(value!);
                            }
                        }
                        result.ColumnValues = stringColumns;

                        results.Add(result);
                    }
                }
            }
            finally
            {
                _context.Database.CloseConnection();
            }
        }

        return results;
    }

    public async Task<List<PolygonGenericConfigTypedModel>> GetTypedPolygonsWithinPolygon(string query, string polygonWkt, string typeField)
    {
        // Use Npgsql to execute the raw SQL query
        var results = new List<PolygonGenericConfigTypedModel>();

        using (var command = _context.Database.GetDbConnection().CreateCommand())
        {
            command.CommandText = query;
            command.CommandType = CommandType.Text;
            command.Parameters.Add(new NpgsqlParameter("@p0", polygonWkt));

            _context.Database.OpenConnection();
            try
            {
                using (var reader = command.ExecuteReader())
                {
                    var geometryReader = new WKTReader();
                    int rowCount = 0;
                    while (reader.Read())
                    {
                        rowCount++;
                        try
                        {
                            // Get the geometry WKT string. ST_AsText() drops SRID,
                            // so the parsed geometry comes back as SRID 0. The
                            // controller's containsSearchedLocation check (and the
                            // coverage union/intersection in ConfigController.GetPolygons)
                            // assume HTRS96 for Croatian data — without restoring 3765
                            // here, Polygon.Contains(point) silently returns false for
                            // every row because the searched point is in HTRS96 metres
                            // (~5.6M, 5.0M) while the parsed polygon is interpreted
                            // in an unspecified planar system.
                            var geomWkt = reader.GetString(reader.GetOrdinal("geom"));
                            var geometry = geometryReader.Read(geomWkt);
                            if (geometry != null) geometry.SRID = 3765;

                            // Keep full polygon geometry (Polygon OR MultiPolygon).
                            // Previous code truncated MultiPolygon to the first part,
                            // which produced incorrect contains/overlap behavior for
                            // disjoint land-use zones (e.g. Koristenje_povrsina).
                            if (geometry is not Polygon && geometry is not MultiPolygon)
                            {
                                // Skip if not a polygonal geometry
                                continue;
                            }

                            // Get ID if available
                            int id = 0;
                            try
                            {
                                var idOrdinal = reader.GetOrdinal("id");
                                if (!reader.IsDBNull(idOrdinal))
                                {
                                    id = reader.GetInt32(idOrdinal);
                                }
                            }
                            catch
                            {
                                // ID column might not exist, that's okay
                            }

                            // Get type value
                            string typeValue = "";
                            if (!string.IsNullOrWhiteSpace(typeField))
                            {
                                try
                                {
                                    var typeOrdinal = reader.GetOrdinal(typeField);
                                    if (!reader.IsDBNull(typeOrdinal))
                                    {
                                        typeValue = ConvertTypeValue(reader.GetValue(typeOrdinal));
                                    }
                                }
                                catch
                                {
                                    // Type field might not exist, that's okay
                                }
                            }

                            var result = new PolygonGenericConfigTypedModel
                            {
                                Id = id,
                                Geometry = geometry,
                                Type = typeValue
                            };

                            // Add additional columns dynamically
                            var stringColumns = new List<string>();
                            for (int i = 0; i < reader.FieldCount; i++)
                            {
                                string columnName = reader.GetName(i);
                                if (columnName != "id" && columnName != "geom" && columnName != typeField)
                                {
                                    var value = reader.IsDBNull(i) ? null : reader.GetValue(i).ToString();
                                    stringColumns.Add(value!);
                                }
                            }
                            result.ColumnValues = stringColumns;

                            results.Add(result);
                        }
                        catch (Exception ex)
                        {
                            // Log error but continue processing other rows
                            Console.WriteLine($"Error processing polygon row {rowCount}: {ex.Message}");
                            Console.WriteLine($"Stack trace: {ex.StackTrace}");
                            continue;
                        }
                    }
                }
            }
            finally
            {
                _context.Database.CloseConnection();
            }
        }

        return results;
    }

    public async Task<List<PointGenericGroupedModel>> GetGroupedWithinPolygon(string query, string polygonWkt)
    {
        // Use Npgsql to execute the raw SQL query
        var groupedResults = new Dictionary<string, List<PointGenericConfigModel>>();

        using (var command = _context.Database.GetDbConnection().CreateCommand())
        {
            command.CommandText = query;
            command.CommandType = CommandType.Text;
            command.Parameters.Add(new NpgsqlParameter("@p0", polygonWkt));

            _context.Database.OpenConnection();
            try
            {
                using (var reader = command.ExecuteReader())
                {
                    var geometryReader = new WKTReader();
                    while (reader.Read())
                    {
                        var type = ConvertTypeValue(reader.GetValue(reader.GetOrdinal("type")));
                        
                        if (!groupedResults.ContainsKey(type))
                        {
                            groupedResults[type] = new List<PointGenericConfigModel>();
                        }

                        // ST_AsText() drops SRID; restore HTRS96 explicitly.
                        var pointGeom = geometryReader.Read(reader.GetString(reader.GetOrdinal("geom"))) as Point;
                        if (pointGeom != null) pointGeom.SRID = 3765;
                        var result = new PointGenericConfigModel
                        {
                            Geometry = pointGeom!
                        };

                        // Add additional columns dynamically
                        var stringColumns = new List<string>();
                        for (int i = 0; i < reader.FieldCount; i++)
                        {
                            string columnName = reader.GetName(i);
                            if (columnName != "id" && columnName != "geom" && columnName != "type")
                            {
                                var value = reader.IsDBNull(i) ? null : reader.GetValue(i).ToString();
                                stringColumns.Add(value!);
                            }
                        }
                        result.ColumnValues = stringColumns;

                        groupedResults[type].Add(result);
                    }
                }
            }
            finally
            {
                _context.Database.CloseConnection();
            }
        }

        // Convert dictionary to list of grouped models
        return groupedResults.Select(kvp => new PointGenericGroupedModel
        {
            Type = kvp.Key,
            Points = kvp.Value
        }).ToList();
    }

    // POI Data Management Methods
    public Task<List<object>> GetRawData(string query) => GetRawData(query, null!);

    public async Task<List<object>> GetRawData(string query, Dictionary<string, object?> parameters)
    {
        var results = new List<object>();

        using (var command = _context.Database.GetDbConnection().CreateCommand())
        {
            command.CommandText = query;
            command.CommandType = CommandType.Text;

            if (parameters != null)
            {
                foreach (var param in parameters)
                {
                    command.Parameters.Add(new NpgsqlParameter($"@{param.Key}", param.Value ?? DBNull.Value));
                }
            }

            _context.Database.OpenConnection();
            try
            {
                using (var reader = command.ExecuteReader())
                {
                    while (reader.Read())
                    {
                        var record = new Dictionary<string, object?>();
                        for (int i = 0; i < reader.FieldCount; i++)
                        {
                            var columnName = reader.GetName(i);
                            var value = reader.IsDBNull(i) ? null : reader.GetValue(i);
                            record[columnName] = value;
                        }
                        results.Add(record);
                    }
                }
            }
            finally
            {
                _context.Database.CloseConnection();
            }
        }

        return results;
    }

    public async Task<List<object>> GetRawDataWithinPolygon(string query, string polygonWkt)
    {
        var results = new List<object>();

        using (var command = _context.Database.GetDbConnection().CreateCommand())
        {
            command.CommandText = query;
            command.CommandType = CommandType.Text;
            command.Parameters.Add(new NpgsqlParameter("@p0", polygonWkt));

            _context.Database.OpenConnection();
            try
            {
                using (var reader = command.ExecuteReader())
                {
                    while (reader.Read())
                    {
                        var record = new Dictionary<string, object?>();
                        for (int i = 0; i < reader.FieldCount; i++)
                        {
                            var columnName = reader.GetName(i);
                            var value = reader.IsDBNull(i) ? null : reader.GetValue(i);
                            record[columnName] = value;
                        }
                        results.Add(record);
                    }
                }
            }
            finally
            {
                _context.Database.CloseConnection();
            }
        }

        return results;
    }

    public async Task<bool> ExecuteRawQuery(string query, object? parameters = null)
    {
        using (var command = _context.Database.GetDbConnection().CreateCommand())
        {
            command.CommandText = query;
            command.CommandType = CommandType.Text;

            if (parameters != null)
            {
                var properties = parameters.GetType().GetProperties();
                foreach (var prop in properties)
                {
                    command.Parameters.Add(new NpgsqlParameter($"@{prop.Name}", prop.GetValue(parameters)));
                }
            }

            _context.Database.OpenConnection();
            try
            {
                var rowsAffected = command.ExecuteNonQuery();
                return rowsAffected > 0;
            }
            finally
            {
                _context.Database.CloseConnection();
            }
        }
    }

    public async Task<object?> ExecuteRawQueryWithResult(string query, Dictionary<string, object?> parameters)
    {
        using (var command = _context.Database.GetDbConnection().CreateCommand())
        {
            command.CommandText = query;
            command.CommandType = CommandType.Text;

            if (parameters != null)
            {
                foreach (var param in parameters)
                {
                    command.Parameters.Add(new NpgsqlParameter($"@{param.Key}", param.Value ?? DBNull.Value));
                }
            }

            _context.Database.OpenConnection();
            try
            {
                using (var reader = command.ExecuteReader())
                {
                    if (reader.Read())
                    {
                        var record = new Dictionary<string, object?>();
                        for (int i = 0; i < reader.FieldCount; i++)
                        {
                            var columnName = reader.GetName(i);
                            var value = reader.IsDBNull(i) ? null : reader.GetValue(i);
                            record[columnName] = value;
                        }
                        return record;
                    }
                }
            }
            finally
            {
                _context.Database.CloseConnection();
            }
        }

        return null;
    }
}
